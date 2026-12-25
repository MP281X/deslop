// The ink-and-paint world renderer on our own WebGL2 layer: shadows, early-Z world, dynamic floor, grass, tears, and sky.
import {Array, Number, Option, Predicate} from 'effect'

import {buildCourt} from './court.ts'
import type {BuiltCourt} from './court.ts'
import {Parts} from './parts.ts'
import {LookAssets} from './shaders.ts'
import {Stage, mat4, mat4Invert, mat4LookAt, mat4Mul, mat4Ortho, mat4Perspective} from './stage.ts'
import type {Mat4, RenderTarget} from './stage.ts'
import {Tears} from './tears.ts'
import {Tiles} from './tiles.ts'

import type {Ground, PlaceSpec} from '#places/place.ts'
import {rng} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const UP_Y: Vec3 = [0, 1, 0]
const UP_Z: Vec3 = [0, 0, 1]

type ShadowLight = {readonly mat: Mat4; readonly target: RenderTarget}

type GrassLayer = {
	readonly ahead: number
	readonly big: number
	readonly bufs: readonly WebGLBuffer[]
	readonly count: number
	readonly from: number
	readonly ibo: WebGLBuffer
	readonly indexCount: number
	readonly side: number
	readonly vao: WebGLVertexArrayObject
}

type GrassConfig = {
	readonly ahead: number
	readonly big: number
	readonly count: number
	readonly from: number
	readonly side: number
	readonly tall: boolean
}

export type CameraView = {
	readonly aimX: number
	readonly aimY: number
	readonly aimZ: number
	readonly fov: number
	readonly x: number
	readonly y: number
	readonly z: number
}

function makeLight(
	stage: Stage,
	sun: readonly [number, number, number],
	r: number,
	near: number,
	far: number,
	size: number
) {
	const dist = (near + far) / 2
	const view = mat4LookAt(
		mat4(),
		{aimX: 0, aimY: 0, aimZ: 0, x: sun[0] * dist, y: sun[1] * dist, z: sun[2] * dist},
		UP_Z
	)
	const proj = mat4Ortho(mat4(), {bottom: -r, far, left: -r, near, right: r, top: r})
	return {mat: mat4Mul(mat4(), proj, view), target: stage.createShadowTarget(size)} satisfies ShadowLight
}

function makeGrassLayer(gl: WebGL2RenderingContext, rand: () => number, config: GrassConfig) {
	const pos = config.tall
		? new Float32Array([-1, 0, 0, 1, 0, 0, -1, 0.5, 0, 1, 0.5, 0, 0, 1, 0])
		: new Float32Array([-1, 0, 0, 1, 0, 0, 0, 1, 0])
	const idx = config.tall ? new Uint16Array([0, 1, 2, 1, 3, 2, 2, 3, 4]) : new Uint16Array([0, 1, 2])
	const roots = new Float32Array(config.count * 3)
	const how = new Float32Array(config.count * 4)
	for (const i of Array.range(0, Number.decrement(config.count))) {
		roots[i * 3] = rand() * config.side
		roots[i * 3 + 2] = rand() * config.side
		const l = 0.15 + 0.23 * rand() ** 1.5
		how[i * 4] = l
		how[Number.increment(i * 4)] = l * (0.034 + 0.034 * rand()) * (config.tall ? 1 : 1.5)
		how[i * 4 + 2] = rand()
		how[i * 4 + 3] = rand()
	}
	const vao = gl.createVertexArray()
	const pBuf = gl.createBuffer()
	const rBuf = gl.createBuffer()
	const hBuf = gl.createBuffer()
	const ibo = gl.createBuffer()
	gl.bindVertexArray(vao)
	gl.bindBuffer(gl.ARRAY_BUFFER, pBuf)
	gl.bufferData(gl.ARRAY_BUFFER, pos, gl.STATIC_DRAW)
	gl.enableVertexAttribArray(0)
	gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0)

	gl.bindBuffer(gl.ARRAY_BUFFER, rBuf)
	gl.bufferData(gl.ARRAY_BUFFER, roots, gl.STATIC_DRAW)
	gl.enableVertexAttribArray(1)
	gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0)
	gl.vertexAttribDivisor(1, 1)

	gl.bindBuffer(gl.ARRAY_BUFFER, hBuf)
	gl.bufferData(gl.ARRAY_BUFFER, how, gl.STATIC_DRAW)
	gl.enableVertexAttribArray(2)
	gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 0, 0)
	gl.vertexAttribDivisor(2, 1)

	gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
	gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW)
	// oxlint-disable-next-line unicorn/no-null -- WebGL unbind requires null
	gl.bindVertexArray(null)
	return {
		ahead: config.ahead,
		big: config.big,
		bufs: [pBuf, rBuf, hBuf],
		count: config.count,
		from: config.from,
		ibo,
		indexCount: idx.length,
		side: config.side,
		vao
	} satisfies GrassLayer
}

export type FigureRenderHook = {
	readonly drawColor: (stage: Stage, assets: LookAssets) => void
	readonly drawShadow: (stage: Stage, lightViewProj: Mat4) => void
}

export class Look {
	readonly stage: Stage
	readonly assets: LookAssets
	readonly tears: Tears
	readonly parts: Parts
	readonly tiles: Tiles

	private readonly court: BuiltCourt
	private readonly far: ShadowLight
	private readonly near: ShadowLight
	private readonly fig: ShadowLight
	private readonly grassLayers: readonly [GrassLayer, GrassLayer]
	private readonly viewMat = mat4()
	private readonly skyDir: readonly [number, number, number]
	private grassEnabled = true

	constructor(
		canvas: HTMLCanvasElement,
		place: PlaceSpec,
		ground: Ground,
		options: {readonly antialias?: boolean; readonly coarse?: boolean; readonly preserve?: boolean} = {}
	) {
		this.stage = new Stage(canvas, options)
		const gl = this.stage.gl
		this.assets = new LookAssets(this.stage)
		this.tears = new Tears(this.stage)
		this.parts = new Parts(gl)

		this.court = buildCourt(place.site)
		this.court.solid.attach(gl)
		this.court.lines.attach(gl)

		const groundTex = this.stage.createDataTexture(this.court.size, this.court.size, this.court.field, {
			clamp: true,
			format: gl.RG,
			internalFormat: gl.RG32F,
			linear: false,
			type: gl.FLOAT
		})
		this.tiles = new Tiles(gl, this.court.field, this.court.size, groundTex)

		const small = options.coarse === true
		this.far = makeLight(this.stage, this.assets.sun, 230, 1, 600, small ? 2048 : 4096)
		this.near = makeLight(this.stage, this.assets.sun, 29, 1, 160, small ? 2048 : 3072)
		this.fig = makeLight(this.stage, this.assets.sun, 21, 1, 160, small ? 1024 : 1536)

		this.assets.farM.set(this.far.mat)
		this.assets.nearM.set(this.near.mat)
		this.assets.figM.set(this.fig.mat)
		this.assets.farTex = Option.some(this.far.target.texture)
		this.assets.nearTex = Option.some(this.near.target.texture)
		this.assets.figTex = Option.some(this.fig.target.texture)
		this.assets.whoTex = Option.some(this.tears.who.texture)
		this.assets.groundTex = Option.some(groundTex)

		const rg = rng(9)
		this.grassLayers = [
			makeGrassLayer(gl, rg, {ahead: 5.6, big: 0, count: small ? 9000 : 16_000, from: 0, side: 13, tall: true}),
			makeGrassLayer(gl, rg, {ahead: 13, big: 0.6, count: small ? 8000 : 14_000, from: 5, side: 30, tall: false})
		]

		const sl = Math.hypot(0.1, 0.5, -0.86)
		this.skyDir = [0.1 / sl, 0.5 / sl, -0.86 / sl]

		this.tiles.follow(ground)
		this.bakeStaticShadow(this.far)
		this.bakeStaticShadow(this.near)
	}

	setGrass(options: {readonly on: boolean}) {
		this.grassEnabled = options.on
	}

	resize(cssWidth: number, cssHeight: number, dpr: number) {
		this.stage.resize(cssWidth, cssHeight, dpr)
	}

	followGround(ground: Ground) {
		if (this.tiles.follow(ground)) {
			this.bakeStaticShadow(this.near)
		}
	}

	private beginShadowPass(target: RenderTarget) {
		this.stage.bindTarget(target)
		this.stage.gl.colorMask(false, false, false, false)
		this.stage.gl.enable(this.stage.gl.DEPTH_TEST)
		this.stage.gl.depthFunc(this.stage.gl.LEQUAL)
		this.stage.gl.depthMask(true)
		this.stage.gl.disable(this.stage.gl.CULL_FACE)
		this.stage.gl.disable(this.stage.gl.BLEND)
		this.stage.gl.clear(this.stage.gl.DEPTH_BUFFER_BIT)
	}

	private endShadowPass() {
		this.stage.gl.colorMask(true, true, true, true)
		this.stage.bindScreen()
	}

	private bakeStaticShadow(light: ShadowLight) {
		this.beginShadowPass(light.target)
		this.assets.depthSolid.use()
		this.assets.depthSolid.uMat4('uViewProj', light.mat)
		this.court.solid.draw()
		this.tiles.solid.draw()
		this.endShadowPass()
	}

	private renderFigureShadow(figures: FigureRenderHook) {
		this.beginShadowPass(this.fig.target)

		this.assets.depthPart.use()
		this.assets.depthPart.uMat4('uViewProj', this.fig.mat)
		this.parts.drawInstanced()

		this.assets.depthSolid.use()
		this.assets.depthSolid.uMat4('uViewProj', this.fig.mat)
		this.parts.cloth.draw()

		figures.drawShadow(this.stage, this.fig.mat)

		this.endShadowPass()
	}

	private updateCamera(camera: CameraView) {
		const aspect = Number.max(0.2, this.stage.width / Number.max(1, this.stage.height))
		mat4Perspective(this.assets.proj, camera.fov, aspect, 0.1, 700)
		mat4LookAt(this.viewMat, camera, UP_Y)
		mat4Mul(this.assets.viewProj, this.assets.proj, this.viewMat)
		mat4Invert(this.assets.invViewProj, this.assets.viewProj)
		this.assets.camPos[0] = camera.x
		this.assets.camPos[1] = camera.y
		this.assets.camPos[2] = camera.z
		const dirX = camera.aimX - camera.x
		const dirZ = camera.aimZ - camera.z
		const dlRaw = Math.hypot(dirX, dirZ)
		const dl = dlRaw === 0 ? 1 : dlRaw
		this.assets.eye[0] = camera.x
		this.assets.eye[1] = camera.z
		this.assets.eye[2] = dirX / dl
		this.assets.eye[3] = dirZ / dl
	}

	private drawPartsAndHull() {
		this.stage.gl.disable(this.stage.gl.CULL_FACE)
		this.stage.gl.depthMask(true)
		this.stage.gl.depthFunc(this.stage.gl.LEQUAL)
		this.assets.bodyPart.use()
		this.assets.bindCommon(this.assets.bodyPart, this.stage)
		this.parts.drawInstanced()

		this.assets.bodySolid.use()
		this.assets.bindCommon(this.assets.bodySolid, this.stage)
		this.parts.cloth.draw()

		this.stage.gl.enable(this.stage.gl.CULL_FACE)
		this.stage.gl.cullFace(this.stage.gl.FRONT)
		this.assets.hullPart.use()
		this.assets.bindCommon(this.assets.hullPart, this.stage)
		this.parts.drawInstanced()

		this.assets.hullSolid.use()
		this.assets.bindCommon(this.assets.hullSolid, this.stage)
		this.parts.cloth.draw()
		this.stage.gl.cullFace(this.stage.gl.BACK)
		this.stage.gl.disable(this.stage.gl.CULL_FACE)
	}

	private drawFloorAndGrass() {
		this.assets.stoneTorn.use()
		this.assets.bindCommon(this.assets.stoneTorn, this.stage)
		this.assets.stoneTorn.uTex('uBrush', 6, this.assets.brush)
		this.assets.stoneTorn.uTex('uPal', 7, this.assets.palette)
		this.tiles.solid.draw()

		const groundTex = Option.getOrUndefined(this.assets.groundTex)
		if (this.grassEnabled && Predicate.isNotUndefined(groundTex)) {
			this.assets.grass.use()
			this.assets.bindCommon(this.assets.grass, this.stage)
			this.assets.grass.uTex('uGround', 6, groundTex)
			for (const layer of this.grassLayers) {
				this.assets.grass.u4f('uTile', layer.side, layer.ahead, layer.big, layer.from)
				this.stage.gl.bindVertexArray(layer.vao)
				this.stage.gl.drawElementsInstanced(
					this.stage.gl.TRIANGLES,
					layer.indexCount,
					this.stage.gl.UNSIGNED_SHORT,
					0,
					layer.count
				)
			}
		}
	}

	private isHoleOpen() {
		return (this.assets.hole[3] ?? 0) > 0.02
	}

	private drawStaticCourt() {
		this.stage.gl.enable(this.stage.gl.CULL_FACE)
		this.stage.gl.cullFace(this.stage.gl.BACK)
		// The depth drawn first knows no hole, so with a hole open the stone is drawn alone.
		if (!this.isHoleOpen()) {
			this.stage.gl.colorMask(false, false, false, false)
			this.assets.depthSolid.use()
			this.assets.depthSolid.uMat4('uViewProj', this.assets.viewProj)
			this.court.solid.draw()
			this.stage.gl.colorMask(true, true, true, true)
			this.stage.gl.depthFunc(this.stage.gl.EQUAL)
			this.stage.gl.depthMask(false)
		}
		this.stage.gl.disable(this.stage.gl.CULL_FACE)
		const stone = this.isHoleOpen() ? this.assets.stoneTorn : this.assets.stone
		stone.use()
		this.assets.bindCommon(stone, this.stage)
		stone.uTex('uBrush', 6, this.assets.brush)
		stone.uTex('uPal', 7, this.assets.palette)
		this.court.solid.draw()
	}

	private drawSkyAndStrokes() {
		this.stage.gl.depthFunc(this.stage.gl.LEQUAL)
		this.stage.gl.depthMask(true)
		this.assets.flat.use()
		this.assets.flat.uMat4('uViewProj', this.assets.viewProj)
		this.parts.drawFlat()

		this.stage.gl.depthFunc(this.stage.gl.LEQUAL)
		this.stage.gl.depthMask(false)
		this.assets.sky.use()
		this.assets.bindCommon(this.assets.sky, this.stage)
		this.assets.sky.uMat4('uInv', this.assets.invViewProj)
		this.assets.sky.u3f('uC', this.skyDir[0], this.skyDir[1], this.skyDir[2])
		this.assets.sky.uTex('uSkyA', 6, this.assets.skyA)
		this.assets.sky.uTex('uSkyB', 7, this.assets.skyB)
		this.stage.drawQuad()

		this.stage.gl.enable(this.stage.gl.BLEND)
		this.stage.gl.blendFunc(this.stage.gl.SRC_ALPHA, this.stage.gl.ONE_MINUS_SRC_ALPHA)
		const stroke = this.isHoleOpen() ? this.assets.strokeTorn : this.assets.stroke
		stroke.use()
		this.assets.bindCommon(stroke, this.stage)
		this.court.lines.draw()

		this.assets.strokeTorn.use()
		this.assets.bindCommon(this.assets.strokeTorn, this.stage)
		this.tiles.lines.draw()

		this.stage.gl.disable(this.stage.gl.BLEND)
		this.stage.gl.depthMask(true)
	}

	render(camera: CameraView, figures: FigureRenderHook) {
		this.updateCamera(camera)
		this.tears.both(this.assets.colour)
		this.renderFigureShadow(figures)

		this.stage.bindScreen()
		this.stage.gl.clearColor(0.6, 0.6, 0.6, 1)
		this.stage.gl.clearDepth(1)
		this.stage.gl.colorMask(true, true, true, true)
		this.stage.gl.depthMask(true)
		this.stage.gl.enable(this.stage.gl.DEPTH_TEST)
		this.stage.gl.depthFunc(this.stage.gl.LEQUAL)
		this.stage.gl.disable(this.stage.gl.BLEND)
		this.stage.gl.clear(this.stage.gl.COLOR_BUFFER_BIT + this.stage.gl.DEPTH_BUFFER_BIT)

		figures.drawColor(this.stage, this.assets)
		this.drawPartsAndHull()
		this.drawFloorAndGrass()
		this.drawStaticCourt()
		this.drawSkyAndStrokes()
	}

	setPool(x: number, z: number, radius: number, y: number) {
		this.assets.pool[0] = x
		this.assets.pool[1] = z
		this.assets.pool[2] = radius
		this.assets.pool[3] = y
	}

	setHole(p: Vec3, radius: number) {
		this.assets.hole[0] = p[0]
		this.assets.hole[1] = p[1]
		this.assets.hole[2] = p[2]
		this.assets.hole[3] = radius
	}

	dispose() {
		this.court.solid.dispose()
		this.court.lines.dispose()
		this.tiles.dispose()
		this.parts.dispose()
		this.tears.dispose()
		for (const layer of this.grassLayers) {
			this.stage.gl.deleteVertexArray(layer.vao)
			this.stage.gl.deleteBuffer(layer.ibo)
			for (const b of layer.bufs) this.stage.gl.deleteBuffer(b)
		}
		for (const light of [this.far, this.near, this.fig]) {
			this.stage.gl.deleteTexture(light.target.texture)
			this.stage.gl.deleteFramebuffer(light.target.fbo)
		}
		Option.map(this.assets.groundTex, tex => this.stage.gl.deleteTexture(tex))
		this.stage.dispose()
	}
}
