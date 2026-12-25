// A picture of the town: one still shadow and one that moves, corners and mist in small, a mirror for the puddles, the colours, and the pen last.
import {Array, HashSet, MutableHashMap, Number, Option, Order, Predicate, Tuple, pipe} from 'effect'

import {Floor} from './floor.ts'
import {Model} from './model.ts'
import {Painter} from './painter.ts'
import type {Drawn} from './painter.ts'
import {blades, leaves, puffs, wind} from './scatter.ts'
import type {Many} from './scatter.ts'
import {Rain} from './sky.ts'
import {Stage, mat4, mat4Invert, mat4LookAt, mat4Mul, mat4Ortho, mat4Perspective} from './stage.ts'
import type {DeepTarget, Mat4, RenderTarget} from './stage.ts'
import {setWeather} from './weather.ts'
import type {Weather} from './weather.ts'
import {LAMPS, ZONES} from './world.ts'

import type {Ground, PlaceSpec, Stub} from '#places/place.ts'
import type {Layer, Stuff, Town} from '#places/town.ts'
import {add, cross, dot, mul, rng, sub, unit} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const UP: Vec3 = [0, 1, 0]
const NEAR = 0.15
const FAR = 900
// The width of the pen.
const PEN = 1.7
// Half the width of the town the still shadow covers, and where its middle is.
const STILL_HALF = 37
const STILL_MIDDLE: Vec3 = [-1, 0, -13]
const MOVING_HALF = 17
// How large the corners and mist are drawn, beside the picture.
const SMALL = 0.3
// How large the puddles' mirror is.
const MIRROR = 0.36
const SUN = unit([-0.6, 0.6, 0.46])
// Which layers go into which pass.
const BAKED = HashSet.make<Layer[]>('stands', 'under')
const HANGING = HashSet.make<Layer[]>('hangs')
const MIRRORED = HashSet.make<Layer[]>('stands', 'hangs')
const EVERY = HashSet.make<Layer[]>('stands', 'under', 'hangs', 'far')

export type CameraView = {
	readonly aimX: number
	readonly aimY: number
	readonly aimZ: number
	readonly fov: number
	readonly x: number
	readonly y: number
	readonly z: number
}

// The ink round an enemy: where, how wide, how red.
export type Ring = {readonly at: Vec3; readonly red: number; readonly wide: number}

type Placed = {readonly layer: Layer; readonly model: Model; readonly stuff: Stuff}

type Targets = {
	readonly air: readonly [RenderTarget, RenderTarget]
	readonly mirror: DeepTarget
	readonly picture: DeepTarget
	readonly shape: DeepTarget
	readonly shine: readonly [RenderTarget, RenderTarget]
}

function sunFrom(middle: Vec3, half: number, out: Mat4) {
	const from = add(middle, SUN, 80)
	const view = mat4LookAt(
		mat4(),
		{aimX: middle[0], aimY: middle[1], aimZ: middle[2], x: from[0], y: from[1], z: from[2]},
		UP
	)
	return mat4Mul(out, mat4Ortho(mat4(), {bottom: -half, far: 150, left: -half, near: 4, right: half, top: half}), view)
}

export class Look {
	readonly stage: Stage
	readonly painter: Painter
	readonly town: Town
	rings: readonly Ring[] = []

	private readonly models: readonly Placed[]
	private readonly floor: Floor
	private readonly blades: Many
	private readonly leaves: Many
	private readonly puffs: Many
	private readonly wind: Many
	private readonly rain: Rain
	private readonly still: RenderTarget
	private readonly moving: RenderTarget
	private readonly noise: WebGLTexture
	private readonly stillM = mat4()
	private readonly movingM = mat4()
	private readonly proj = mat4()
	private readonly view = mat4()
	private readonly eyeM = mat4()
	private readonly mirrorM = mat4()
	private readonly back = mat4()
	private targets: Option.Option<Targets> = Option.none()
	private style = 1
	private sky: Weather = 'sun'

	constructor(
		canvas: HTMLCanvasElement,
		place: PlaceSpec,
		ground: Ground,
		options: {readonly coarse?: boolean; readonly preserve?: boolean} = {}
	) {
		this.stage = new Stage(canvas, options)
		const gl = this.stage.gl
		this.painter = new Painter(this.stage)
		this.town = place.build()
		this.models = pipe(
			this.town.piles,
			MutableHashMap.values,
			Array.fromIterable,
			Array.map(part => ({layer: part.layer, model: new Model(gl, part.pile), stuff: part.stuff}))
		)
		this.floor = new Floor(gl)
		this.blades = blades(gl, this.town.tufts)
		this.leaves = leaves(gl, this.town)
		this.puffs = puffs(gl, this.town.vents)
		this.wind = wind(gl)
		this.rain = new Rain(gl)
		this.still = this.stage.createShadowTarget(options.coarse === true ? 3072 : 4096)
		this.moving = this.stage.createShadowTarget(2048)
		const chance = rng(7)
		this.noise = this.stage.createDataTexture(
			256,
			256,
			Uint8Array.from({length: 256 * 256 * 4}, () => chance() * 256),
			{format: gl.RGBA, internalFormat: gl.RGBA8, linear: true, type: gl.UNSIGNED_BYTE}
		)
		sunFrom(STILL_MIDDLE, STILL_HALF, this.stillM)
		this.painter.world.set('uSun', SUN)
		this.painter.world.set('uStillM', this.stillM)
		this.painter.world.set('uPen', [PEN])
		this.weather = 'sun'
		this.painter.world.send()
		this.painter.settle()
		this.painter.world.bind('noise', this.noise)
		this.floor.follow(ground, [])
		this.bake()
	}

	get weather() {
		return this.sky
	}

	set weather(weather: Weather) {
		this.sky = weather
		setWeather(this.painter.world, weather)
	}

	resize(cssWidth: number, cssHeight: number, dpr: number) {
		const wide = this.stage.width
		const tall = this.stage.height
		this.stage.resize(cssWidth, cssHeight, dpr)
		if (Option.isSome(this.targets) && wide === this.stage.width && tall === this.stage.height) return
		this.freeTargets()
		const part = (k: number) =>
			Tuple.make(
				Number.max(1, Number.round(this.stage.width * k, 0)),
				Number.max(1, Number.round(this.stage.height * k, 0))
			)
		const small = part(SMALL)
		const mirror = part(MIRROR)
		const quarter = part(0.25)
		this.targets = Option.some({
			air: [this.stage.createColorTarget(...small), this.stage.createColorTarget(...small)],
			mirror: this.stage.createDeepTarget(...mirror),
			picture: this.stage.createDeepTarget(this.stage.width, this.stage.height, {samples: 4}),
			shape: this.stage.createDeepTarget(...small, {sharp: true}),
			shine: [this.stage.createColorTarget(...quarter), this.stage.createColorTarget(...quarter)]
		})
	}

	private freeTargets() {
		Option.map(this.targets, targets => {
			for (const target of [...targets.air, ...targets.shine, targets.mirror, targets.picture, targets.shape]) {
				this.stage.free(target)
			}
		})
	}

	followGround(ground: Ground, stubs: readonly Stub[]) {
		if (!this.floor.follow(ground, stubs)) return
		this.blades.follow(ground)
		this.leaves.follow(ground)
		this.bake()
	}

	// Only depth, seen from the sun.
	private startShadow(target: RenderTarget) {
		this.stage.bindTarget(target)
		this.stage.gl.colorMask(false, false, false, false)
		this.stage.gl.enable(this.stage.gl.DEPTH_TEST)
		this.stage.gl.depthFunc(this.stage.gl.LEQUAL)
		this.stage.gl.depthMask(true)
		this.stage.gl.disable(this.stage.gl.CULL_FACE)
		this.stage.gl.disable(this.stage.gl.BLEND)
		this.stage.gl.clear(this.stage.gl.DEPTH_BUFFER_BIT)
	}

	private bake() {
		this.startShadow(this.still)
		this.painter.take('shadow').uMat4('uFrom', this.stillM)
		this.drawModels(BAKED)
		this.floor.stones.mesh.draw()
		this.painter.take('leafShadow').uMat4('uFrom', this.stillM)
		this.leaves.draw()
		this.stage.gl.colorMask(true, true, true, true)
	}

	private drawModels(layers: HashSet.HashSet<Layer>) {
		for (const part of this.models) if (HashSet.has(layers, part.layer)) part.model.mesh.draw()
	}

	private castMoving(figures: Drawn, me: Vec3, way: Vec3) {
		const middle = add([me[0], 0, me[2]], way, 7)
		// Whole steps of the map, so that no edge crawls.
		const right = unit(cross(UP, SUN))
		const up = cross(SUN, right)
		const step = (MOVING_HALF * 2) / this.moving.width
		function snap(axis: Vec3) {
			return Number.round(dot(middle, axis) / step, 0) * step
		}
		sunFrom(add(add(mul(right, snap(right)), up, snap(up)), SUN, dot(middle, SUN)), MOVING_HALF, this.movingM)
		this.painter.world.set('uMovingM', this.movingM)
		this.painter.world.send()
		this.startShadow(this.moving)
		this.painter.take('shadow').uMat4('uFrom', this.movingM)
		this.drawModels(HANGING)
		figures.shadow(this.painter, this.movingM)
		this.stage.gl.colorMask(true, true, true, true)
	}

	private clear(alpha: number) {
		this.stage.gl.clearColor(0, 0, 0, alpha)
		this.stage.gl.clearDepth(1)
		this.stage.gl.depthMask(true)
		this.stage.gl.enable(this.stage.gl.DEPTH_TEST)
		this.stage.gl.depthFunc(this.stage.gl.LEQUAL)
		this.stage.gl.disable(this.stage.gl.BLEND)
		this.stage.gl.enable(this.stage.gl.CULL_FACE)
		this.stage.gl.cullFace(this.stage.gl.BACK)
		this.stage.gl.clear(this.stage.gl.COLOR_BUFFER_BIT + this.stage.gl.DEPTH_BUFFER_BIT)
	}

	private drawAir(targets: Targets, figures: Drawn) {
		const gl = this.stage.gl
		const world = this.painter.world
		this.stage.bindTarget(targets.shape)
		this.clear(0)
		this.painter.take('shape').uMat4('uTurn', this.view)
		this.drawModels(EVERY)
		this.floor.stones.mesh.draw()
		this.floor.earth.mesh.draw()
		figures.shape(this.painter, this.view)
		gl.disable(gl.DEPTH_TEST)
		gl.disable(gl.CULL_FACE)
		world.bind('paint', targets.shape.texture)
		world.bind('height', targets.shape.depth)
		this.stage.bindTarget(targets.air[0])
		this.painter.take('shade').uMat4('uBack', this.back)
		this.stage.drawQuad()
		const blur = this.painter.take('blur')
		for (const way of [0, 1] as const) {
			world.bind('paint', targets.air[way].texture)
			this.stage.bindTarget(targets.air[way === 0 ? 1 : 0])
			blur.u2f('uWay', way === 0 ? 2.8 / this.stage.width : 0, way === 0 ? 0 : 2.8 / this.stage.height)
			this.stage.drawQuad()
		}
	}

	private drawSolid(layers: HashSet.HashSet<Layer>) {
		for (const brush of ['solid', 'glow'] as const) {
			const program = this.painter.take(brush)
			for (const part of this.models) {
				if (
					HashSet.has(layers, part.layer) &&
					part.stuff !== 'pave' &&
					(part.stuff === 'glow') === (brush === 'glow')
				) {
					this.painter.sheets.wear(this.painter.world, program, part.stuff)
					part.model.mesh.draw()
				}
			}
		}
	}

	private drawFloor() {
		const painter = this.painter
		const ground = painter.take('ground')
		painter.sheets.wear(painter.world, ground, 'pave')
		this.floor.stones.mesh.draw()
		for (const part of this.models) if (part.stuff === 'pave') part.model.mesh.draw()
		const solid = painter.take('solid')
		painter.sheets.wear(painter.world, solid, 'wall')
		this.floor.earth.mesh.draw()
	}

	private drawGreen() {
		this.stage.gl.disable(this.stage.gl.CULL_FACE)
		this.painter.take('blade')
		this.blades.draw()
		this.painter.take('leaf')
		this.leaves.draw()
	}

	private drawSky() {
		this.stage.gl.disable(this.stage.gl.CULL_FACE)
		this.stage.gl.depthMask(false)
		this.painter.world.bind('clouds', this.painter.sheets.clouds)
		this.painter.take('sky')
		this.stage.drawQuad()
	}

	private drawInk(layers: HashSet.HashSet<Layer>, figures: Drawn, options: {readonly isFloor: boolean}) {
		const gl = this.stage.gl
		const inked = Array.filter(this.models, part => HashSet.has(layers, part.layer))
		gl.depthMask(true)
		gl.enable(gl.CULL_FACE)
		gl.cullFace(gl.FRONT)
		this.painter.take('hull')
		for (const part of inked) part.model.drawSkin()
		gl.cullFace(gl.BACK)
		gl.disable(gl.CULL_FACE)
		gl.depthMask(false)
		gl.enable(gl.BLEND)
		gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
		this.painter.take('stroke')
		for (const part of inked) part.model.pens.draw()
		if (options.isFloor) {
			this.floor.stones.pens.draw()
			this.floor.earth.pens.draw()
		}
		figures.ink(this.painter)
	}

	private drawMirror(targets: Targets, camera: CameraView, figures: Drawn) {
		mat4LookAt(
			this.view,
			{aimX: camera.aimX, aimY: -camera.aimY, aimZ: camera.aimZ, x: camera.x, y: -camera.y, z: camera.z},
			UP
		)
		mat4Mul(this.mirrorM, this.proj, this.view)
		this.painter.world.set('uView', this.mirrorM)
		this.painter.world.set('uUnview', mat4Invert(mat4(), this.mirrorM))
		this.painter.world.set('uMirrorM', this.mirrorM)
		this.painter.world.set('uEye', [camera.x, -camera.y, camera.z])
		this.painter.world.set('uAir', [0])
		this.painter.world.send()
		this.stage.bindTarget(targets.mirror)
		this.clear(0)
		this.drawSolid(MIRRORED)
		figures.colour(this.painter)
		this.drawGreen()
		this.drawSky()
		this.drawInk(MIRRORED, figures, {isFloor: false})
	}

	private look(camera: CameraView) {
		const aspect = this.stage.width / this.stage.height
		const slope = Math.tan((camera.fov * Math.PI) / 360)
		mat4Perspective(this.proj, camera.fov, aspect, NEAR, FAR)
		mat4LookAt(this.view, camera, UP)
		mat4Invert(this.back, this.view)
		mat4Mul(this.eyeM, this.proj, this.view)
		this.painter.world.set('uView', this.eyeM)
		this.painter.world.set('uUnview', mat4Invert(mat4(), this.eyeM))
		this.painter.world.set('uEye', [camera.x, camera.y, camera.z])
		this.painter.world.set('uAir', [1])
		this.painter.world.set('uLens', [NEAR, FAR, slope * aspect, slope])
	}

	private light(me: Vec3) {
		// The nearest lamps light the picture.
		pipe(
			this.town.lamps,
			Array.sortWith(lamp => {
				const d = sub(lamp.at, me)
				return dot(d, d)
			}, Order.Number),
			Array.take(LAMPS),
			Array.forEach((lamp, i) => {
				this.painter.world.set('uLamp', lamp.at, i)
				this.painter.world.set('uLampC', lamp.colour, i)
			})
		)
		Array.forEach(Array.range(0, Number.decrement(ZONES)), i => {
			const ring = this.rings[i]
			this.painter.world.set('uZones', Predicate.isUndefined(ring) ? [0, 0, 0, 0] : [...ring.at, ring.wide], i)
			this.painter.world.set('uZoneRed', [ring?.red ?? 0], i)
		})
	}

	// Colour washes up from below, or ink comes down over it.
	private wash(me: Vec3, now: {readonly dt: number; readonly isColour: boolean}) {
		const before = this.style
		this.style = now.isColour ? Number.min(1, before + now.dt) : Number.max(0, before - now.dt)
		this.painter.world.set('uStyle', [this.style])
		if (before === 0 || before === 1) this.painter.world.set('uTear', [me[0], me[1] - 30, me[2], 120])
	}

	render(
		camera: CameraView,
		figures: Drawn,
		now: {
			readonly dt: number
			readonly go: number
			readonly isColour: boolean
			readonly me: Vec3
			readonly time: number
		}
	) {
		const targets = Option.getOrUndefined(this.targets)
		if (Predicate.isUndefined(targets)) return
		const gl = this.stage.gl
		const world = this.painter.world
		const way = unit([camera.aimX - camera.x, 0, camera.aimZ - camera.z])
		this.wash(now.me, now)
		this.light(now.me)
		world.set('uT', [now.time])
		world.set('uMe', now.me)
		world.set('uGo', [now.go])
		world.set('uRes', [this.stage.width, this.stage.height])
		world.set('uDpr', [this.stage.dpr])
		world.bind('noise', this.noise)
		this.look(camera)
		this.castMoving(figures, now.me, way)
		world.bind('still', this.still.texture)
		world.bind('moving', this.moving.texture)
		this.drawAir(targets, figures)
		world.bind('air', targets.air[0].texture)
		this.drawMirror(targets, camera, figures)
		this.look(camera)
		world.send()
		world.bind('mirror', targets.mirror.texture)
		this.stage.bindSmooth(targets.picture)
		this.clear(0)
		figures.colour(this.painter)
		this.drawSolid(EVERY)
		this.drawFloor()
		this.drawGreen()
		this.drawSky()
		this.drawInk(EVERY, figures, {isFloor: true})
		figures.over(this.painter)
		this.painter.take('puff')
		this.puffs.draw()
		this.painter.take('wind')
		this.wind.draw()
		if (world.one('uRain') > 0) {
			this.painter.take('rain')
			this.rain.draw()
		}
		gl.disable(gl.BLEND)
		gl.depthMask(true)
		this.stage.settle(targets.picture)
		this.finish(targets)
	}

	private finish(targets: Targets) {
		const world = this.painter.world
		this.stage.gl.disable(this.stage.gl.DEPTH_TEST)
		this.stage.gl.disable(this.stage.gl.CULL_FACE)
		world.bind('paint', targets.picture.texture)
		this.stage.bindTarget(targets.shine[0])
		this.painter.take('shine')
		this.stage.drawQuad()
		const soft = this.painter.take('soft')
		for (const way of [0, 1] as const) {
			world.bind('paint', targets.shine[way].texture)
			this.stage.bindTarget(targets.shine[way === 0 ? 1 : 0])
			soft.u2f('uWay', way === 0 ? 4 / this.stage.width : 0, way === 0 ? 0 : 4 / this.stage.height)
			this.stage.drawQuad()
		}
		world.bind('paint', targets.picture.texture)
		world.bind('height', targets.picture.depth)
		world.bind('mirror', targets.shine[0].texture)
		this.stage.bindScreen()
		this.painter.take('last')
		this.stage.drawQuad()
	}

	dispose() {
		for (const part of this.models) part.model.dispose()
		for (const many of [this.blades, this.leaves, this.puffs, this.wind, this.rain, this.floor]) many.dispose()
		this.freeTargets()
		this.stage.free(this.still)
		this.stage.free(this.moving)
		this.stage.gl.deleteTexture(this.noise)
		this.painter.dispose()
		this.stage.dispose()
	}
}
