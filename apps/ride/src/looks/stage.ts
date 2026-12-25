// The graphics chip, and the little of WebGL a look needs. One for the page: every look shares it, the land's numbers and the clay.
import {Array, Function, MutableHashMap, Number, Option, Predicate, String, pipe} from 'effect'

import type {Look} from './look.ts'

import type {Camera} from '#game/camera.ts'
import {TOP} from '#game/rider.ts'
import {TICKS} from '#game/world.ts'
import type {World} from '#game/world.ts'
import type {Ground} from '#land/ground.ts'
import {scarfOf} from '#rig/colours.ts'
import type {Figures, Skin} from '#rig/figures.ts'
import {clamp, mix, smooth} from '#rig/space.ts'

// How many numbers every program can read, see COMMON in paint.ts.
const FRAME = 288
const CHANNELS = [0, 1, 2]
// The land as the chip knows it: a ring of rows, one every metre along the way, from a little behind you to as far as one can see. GROUND in paint.ts reads it.
const ROWS = 1024
// Rows of another land measured for one picture.
const PACE = 40
// Of a land's paint: the ground, its warm patches, the tall blades and the rock.
const TONES = [...Array.range(0, 9), 12]
const HEAVENS = Array.range(0, 12)
// Its columns: a metre apart where one rides, further apart outside.
const ACROSS = Array.makeBy(143, n => {
	const out = Number.max(0, Math.abs(n - 71) - 32)
	return Math.sign(n - 71) * (Number.min(Math.abs(n - 71), 32) + out + 0.05 * out * out)
})

// One list of numbers of a corner: input `at` takes `size` of them, every `stride` bytes from `offset`. `each` is for one a copy instead of one a corner, `isUnit` for 0 to 1, `isWhole` for whole numbers.
export type InputOptions = {
	readonly at: number
	readonly each?: boolean
	readonly isUnit?: boolean
	readonly isWhole?: boolean
	readonly offset?: number
	readonly size: number
	readonly stride?: number
	readonly type?: number
}

export type ProgramOptions = {
	// It draws over what is there without hiding it, see `clear` in the stage.
	readonly isClear?: boolean
	// It never draws on the screen, so there is nothing to try out there.
	readonly isHidden?: boolean
	// What it reads: the chip finishes a program only when it first draws with one.
	readonly layout: WebGLVertexArrayObject
}

export class Program {
	readonly isClear: boolean
	private readonly gl: WebGL2RenderingContext
	private readonly program: WebGLProgram
	private readonly isHidden: boolean
	private readonly layout: WebGLVertexArrayObject
	private readonly sources: readonly [corner: string, dot: string]
	private shaders: readonly WebGLShader[] = []
	private readonly places = MutableHashMap.empty<string, WebGLUniformLocation>()

	constructor(gl: WebGL2RenderingContext, sources: readonly [corner: string, dot: string], options: ProgramOptions) {
		this.gl = gl
		this.program = gl.createProgram()
		this.sources = sources
		this.isClear = options.isClear ?? false
		this.isHidden = options.isHidden ?? false
		this.layout = options.layout
	}

	// The browser builds it meanwhile.
	build() {
		if (Array.isReadonlyArrayNonEmpty(this.shaders)) return
		const [corner, dot] = this.sources
		this.shaders = [this.shade(this.gl.VERTEX_SHADER, corner), this.shade(this.gl.FRAGMENT_SHADER, dot)]
		this.gl.linkProgram(this.program)
	}

	private shade(kind: number, source: string) {
		const shader = this.gl.createShader(kind)
		if (Predicate.isNull(shader)) throw new TypeError('The graphics chip is gone')
		this.gl.shaderSource(shader, `#version 300 es\n${source}`)
		this.gl.compileShader(shader)
		this.gl.attachShader(this.program, shader)
		return shader
	}

	// Asking earlier would make the page wait for the chip.
	isReady() {
		const parallel = this.gl.getExtension('KHR_parallel_shader_compile')
		return (
			Predicate.isNull(parallel) || this.gl.getProgramParameter(this.program, parallel.COMPLETION_STATUS_KHR) === true
		)
	}

	link() {
		if (this.gl.getProgramParameter(this.program, this.gl.LINK_STATUS) !== true) {
			throw new TypeError(
				pipe(
					this.shaders,
					Array.map(shader => this.gl.getShaderInfoLog(shader) ?? ''),
					Array.join('\n')
				)
			)
		}
		this.gl.uniformBlockBinding(this.program, this.gl.getUniformBlockIndex(this.program, 'Frame'), 0)
		const count: unknown = this.gl.getProgramParameter(this.program, this.gl.ACTIVE_UNIFORMS)
		for (const n of Array.makeBy(Predicate.isNumber(count) ? count : 0, Function.identity)) {
			const name = String.replace(this.gl.getActiveUniform(this.program, n)?.name ?? '', '[0]', '')
			const place = this.gl.getUniformLocation(this.program, name)
			if (Predicate.isNotNull(place)) MutableHashMap.set(this.places, name, place)
		}
		this.gl.useProgram(this.program)
		this.give('paint', place => {
			this.gl.uniform1i(place, 0)
		})
		this.give('ring', place => {
			this.gl.uniform1i(place, 1)
		})
		this.give('tile', place => {
			this.gl.uniform1i(place, 2)
		})
	}

	// One corner of the screen, soon painted over: it takes long the first time.
	first() {
		if (this.isHidden) return
		this.use()
		this.gl.bindVertexArray(this.layout)
		this.gl.drawArraysInstanced(this.gl.TRIANGLES, 0, 3, 1)
	}

	// A name the program does not read is left out.
	private give(name: string, write: (place: WebGLUniformLocation) => void) {
		pipe(this.places, MutableHashMap.get(name), Option.map(write))
	}

	use() {
		this.gl.useProgram(this.program)
	}

	// Give a program its numbers: one, or a list of ones, threes or fours.
	one(name: string, value: number) {
		this.give(name, place => {
			this.gl.uniform1f(place, value)
		})
	}

	ones(name: string, list: Float32Array) {
		this.give(name, place => {
			this.gl.uniform1fv(place, list)
		})
	}

	threes(name: string, list: Float32Array) {
		this.give(name, place => {
			this.gl.uniform3fv(place, list)
		})
	}

	fours(name: string, list: Float32Array) {
		this.give(name, place => {
			this.gl.uniform4fv(place, list)
		})
	}
}

export type Mesh = {
	readonly corners: WebGLBuffer
	readonly count: number
	readonly grain: number
	readonly marks: number
	readonly outside: number
	// Its corners as they came, for who grows something on them.
	readonly skin: Uint8Array
	readonly triangles: WebGLBuffer
}

// A shape on its way to the chip.
class Shipment {
	readonly mesh: Mesh
	private readonly gl: WebGL2RenderingContext
	private readonly shape: Skin
	private bytes = 0

	constructor(gl: WebGL2RenderingContext, shape: Skin) {
		this.gl = gl
		this.shape = shape
		this.mesh = {
			corners: gl.createBuffer(),
			count: shape.count,
			grain: shape.grain,
			marks: shape.marks,
			outside: shape.outside,
			skin: shape.corners,
			triangles: gl.createBuffer()
		}
	}

	// Its list `bytes` from byte `from` on, or what is left of the most this picture takes.
	private pour(
		target: number,
		buffer: WebGLBuffer,
		bytes: Uint8Array,
		some: {readonly from: number; readonly most: number}
	) {
		const count = Number.min(some.most, bytes.length - some.from)
		if (some.from < 0 || count <= 0) return 0
		this.gl.bindBuffer(target, buffer)
		if (some.from === 0) this.gl.bufferData(target, bytes.length, this.gl.STATIC_DRAW)
		this.gl.bufferSubData(target, some.from, bytes, some.from, count)
		return count
	}

	// So many more bytes. Says whether all of it is there.
	send(most: number) {
		const long = this.shape.corners.length
		// Or the triangles would land in the layout drawn last.
		// oxlint-disable-next-line unicorn/no-null -- WebGL closes a layout with null
		this.gl.bindVertexArray(null)
		const corners = this.pour(this.gl.ARRAY_BUFFER, this.mesh.corners, this.shape.corners, {from: this.bytes, most})
		this.bytes += corners
		this.bytes += this.pour(this.gl.ELEMENT_ARRAY_BUFFER, this.mesh.triangles, this.shape.triangles, {
			from: this.bytes - long,
			most: most - corners
		})
		return this.bytes === long + this.shape.triangles.length
	}
}

export class Stage {
	readonly gl: WebGL2RenderingContext
	// What every program reads in this picture.
	private readonly frame = new Float32Array(FRAME)

	private readonly figures: Figures
	private readonly shared: WebGLBuffer
	private readonly ring: WebGLTexture
	// Three rows of heights, and one as it goes to the chip: height, and how steep it is across and along.
	private rows = [
		new Float64Array(ACROSS.length),
		new Float64Array(ACROSS.length),
		new Float64Array(ACROSS.length)
	] as const
	private readonly row = new Float32Array(Number.increment(ACROSS.length) * 4)
	private known = 0
	// Up to here the texture still has the land from before the last change.
	private old = 0
	private laid: Ground['stretches'] | readonly [] = []
	private programs: readonly Program[] = []
	private readonly meshes = MutableHashMap.empty<string, Shipment>()

	constructor(canvas: HTMLCanvasElement, figures: Figures) {
		const gl = canvas.getContext('webgl2', {alpha: false, antialias: true, powerPreference: 'high-performance'})
		if (Predicate.isNull(gl)) throw new TypeError('This browser has no WebGL 2')
		this.gl = gl
		this.figures = figures
		this.shared = gl.createBuffer()
		gl.bindBuffer(gl.UNIFORM_BUFFER, this.shared)
		gl.bufferData(gl.UNIFORM_BUFFER, FRAME * 4, gl.DYNAMIC_DRAW)
		gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, this.shared)
		this.ring = gl.createTexture()
		gl.activeTexture(gl.TEXTURE1)
		gl.bindTexture(gl.TEXTURE_2D, this.ring)
		gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, Number.increment(ACROSS.length), ROWS)
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
		gl.enable(gl.DEPTH_TEST)
		gl.depthFunc(gl.LEQUAL)
	}

	// A program is handed over here, and works once `ready` has gone through all of them.
	program(corner: string, dot: string, options: ProgramOptions) {
		const program = new Program(this.gl, [corner, dot], options)
		this.programs = [...this.programs, program]
		return program
	}

	// All side by side, or while somebody rides one ahead, so the picture on the screen never waits for them. `true` hands over to the next frame.
	*ready(options: {readonly isRiding: boolean}) {
		const programs = this.programs
		this.programs = []
		if (!options.isRiding) for (const program of programs) program.build()
		const steps = Array.map(programs, (program, n) => ({next: programs[Number.increment(n)], program}))
		for (const step of steps) {
			const program: Program = step.program
			program.build()
			step.next?.build()
			while (!program.isReady()) yield true
			program.link()
			yield true
			this.gl.enable(this.gl.SCISSOR_TEST)
			this.gl.scissor(0, 0, 1, 1)
			this.clear(program)
			program.first()
			this.clear({isClear: false})
			this.gl.disable(this.gl.SCISSOR_TEST)
			yield true
		}
	}

	// What is drawn now covers only as much as it says, and hides nothing drawn after it.
	clear(options: {readonly isClear: boolean}) {
		if (options.isClear) this.gl.enable(this.gl.BLEND)
		else this.gl.disable(this.gl.BLEND)
		this.gl.blendFuncSeparate(this.gl.ONE, this.gl.ONE_MINUS_SRC_ALPHA, this.gl.ZERO, this.gl.ONE)
		this.gl.depthMask(!options.isClear)
	}

	// One triangle over the whole screen.
	sheet() {
		return this.layout([[this.buffer(new Float32Array([-1, -1, 3, -1, -1, 3])), [{at: 0, size: 2}]]], Option.none())
	}

	buffer(numbers: AllowSharedBufferSource) {
		const buffer = this.gl.createBuffer()
		this.gl.bindBuffer(this.gl.ARRAY_BUFFER, buffer)
		this.gl.bufferData(this.gl.ARRAY_BUFFER, numbers, this.gl.STATIC_DRAW)
		return buffer
	}

	// A list that is written again and again.
	slate(numbers: AllowSharedBufferSource) {
		const buffer = this.gl.createBuffer()
		this.gl.bindBuffer(this.gl.ARRAY_BUFFER, buffer)
		this.gl.bufferData(this.gl.ARRAY_BUFFER, numbers, this.gl.DYNAMIC_DRAW)
		return buffer
	}

	rewrite(buffer: WebGLBuffer, numbers: Float32Array, count: number) {
		this.gl.bindBuffer(this.gl.ARRAY_BUFFER, buffer)
		this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, numbers, 0, count)
	}

	triangles(corners: AllowSharedBufferSource) {
		// Triangles belong to the layout that is open, and in the middle of a ride one is.
		// oxlint-disable-next-line unicorn/no-null -- WebGL closes a layout with null
		this.gl.bindVertexArray(null)
		const buffer = this.gl.createBuffer()
		this.gl.bindBuffer(this.gl.ELEMENT_ARRAY_BUFFER, buffer)
		this.gl.bufferData(this.gl.ELEMENT_ARRAY_BUFFER, corners, this.gl.STATIC_DRAW)
		return buffer
	}

	// How a program reads its corners: which buffers, and in which triangles.
	layout(
		lists: readonly (readonly [buffer: WebGLBuffer, inputs: readonly InputOptions[]])[],
		triangles: Option.Option<WebGLBuffer>
	) {
		const layout = this.gl.createVertexArray()
		this.gl.bindVertexArray(layout)
		for (const list of lists) {
			this.gl.bindBuffer(this.gl.ARRAY_BUFFER, list[0])
			for (const input of list[1]) this.read(input)
		}
		Option.map(triangles, buffer => {
			this.gl.bindBuffer(this.gl.ELEMENT_ARRAY_BUFFER, buffer)
		})
		// oxlint-disable-next-line unicorn/no-null -- WebGL closes a layout with null, or the next buffer would land in it
		this.gl.bindVertexArray(null)
		return layout
	}

	private read(input: InputOptions) {
		const type = input.type ?? this.gl.FLOAT
		const stride = input.stride ?? 0
		const offset = input.offset ?? 0
		this.gl.enableVertexAttribArray(input.at)
		if (input.isWhole === true) this.gl.vertexAttribIPointer(input.at, input.size, type, stride, offset)
		else this.gl.vertexAttribPointer(input.at, input.size, type, input.isUnit ?? false, stride, offset)
		if (input.each === true) this.gl.vertexAttribDivisor(input.at, 1)
	}

	// A figure's shape on the chip, once it is there. With `most` it goes there by so many bytes each time one asks, so that no picture waits for it.
	mesh(figure: string, name: string, most = Infinity) {
		const key = `${figure} ${name}`
		return pipe(
			this.meshes,
			MutableHashMap.get(key),
			Option.orElse(() =>
				Option.map(this.figures.shape(figure, name), shape => {
					const shipment = new Shipment(this.gl, shape)
					MutableHashMap.set(this.meshes, key, shipment)
					return shipment
				})
			),
			Option.filter(shipment => shipment.send(most)),
			Option.map(shipment => shipment.mesh)
		)
	}

	// Copies of a figure whose layout is open. `isSmooth` leaves out the loose strokes between its skin and the marks painted on it.
	trace(mesh: Mesh, look: Pick<Look, 'isSmooth'>, copies = 1) {
		this.gl.drawElementsInstanced(
			this.gl.TRIANGLES,
			look.isSmooth ? mesh.outside : mesh.count,
			this.gl.UNSIGNED_SHORT,
			0,
			copies
		)
		if (!look.isSmooth || mesh.marks === mesh.count) return
		this.gl.drawElementsInstanced(
			this.gl.TRIANGLES,
			mesh.count - mesh.marks,
			this.gl.UNSIGNED_SHORT,
			mesh.marks * 2,
			copies
		)
	}

	private measure(land: Ground, s: number) {
		const [oldest, before, here] = this.rows
		Array.forEach(ACROSS, (x, n) => {
			oldest[n] = land.height(x, s)
		})
		this.rows = [before, here, oldest]
	}

	// The heights that came into sight since the last picture. Another land ahead is measured anew, a little in each picture: until then one sees the old one there. What is near comes at once.
	private learn(land: Ground, s: number) {
		const from = Math.floor(s) - 90
		const to = Math.floor(s) + 640
		const kept =
			this.laid === land.stretches ? this.known : Number.min(this.known, Math.floor(land.since(this.laid)) - 2)
		this.laid = land.stretches
		if (!Number.between(kept, {maximum: to + 200, minimum: from})) {
			this.old = -Infinity
			this.begin(land, Number.decrement(from))
		} else if (kept < this.known) {
			this.old = Number.max(this.old, this.known)
			this.begin(land, kept)
		}
		const until = this.known < this.old ? clamp(this.known + PACE, Math.floor(s) + 200, to) : to
		if (this.known >= until) return
		this.gl.activeTexture(this.gl.TEXTURE1)
		this.gl.bindTexture(this.gl.TEXTURE_2D, this.ring)
		while (this.known < until) {
			this.known += 1
			this.measure(land, Number.increment(this.known))
			this.send(land, this.known)
		}
	}

	private begin(land: Ground, known: number) {
		this.known = known
		this.measure(land, known)
		this.measure(land, Number.increment(known))
	}

	private send(land: Ground, s: number) {
		const [before, here, after] = this.rows
		const steep = land.here(s).steep
		const last = Number.decrement(ACROSS.length)
		Array.forEach(ACROSS, (_, n) => {
			const left = Number.max(0, Number.decrement(n))
			const right = Number.min(last, Number.increment(n))
			this.row[n * 4] = here[n] ?? 0
			this.row[Number.increment(n * 4)] =
				((here[right] ?? 0) - (here[left] ?? 0)) / ((ACROSS[right] ?? 0) - (ACROSS[left] ?? 0))
			this.row[n * 4 + 2] = ((after[n] ?? 0) - (before[n] ?? 0)) / 2
			const slope = Math.hypot(this.row[Number.increment(n * 4)] ?? 0, this.row[n * 4 + 2] ?? 0)
			this.row[n * 4 + 3] = land.hasWalls(s) ? smooth(steep[0], steep[1], slope) : 0
		})
		// The last column is for what is the same all across.
		this.row.set([land.seam(s), land.glow(s), land.water(s), land.base(s)], ACROSS.length * 4)
		this.gl.texSubImage2D(
			this.gl.TEXTURE_2D,
			0,
			0,
			((s % ROWS) + ROWS) % ROWS,
			Number.increment(ACROSS.length),
			1,
			this.gl.RGBA,
			this.gl.FLOAT,
			this.row
		)
	}

	// The colours of the land behind and the one ahead, and how much of the sky is the next one's by now.
	private colour(world: World, origin: number) {
		const view = world.land.view(world.mine.rider.s)
		const turned = world.land.turned(world.mine.rider.s)
		this.frame[52] = view.border - origin
		this.frame[53] = turned
		// The way without end has no edge at its sides.
		this.frame[54] = world.land.hasWalls(world.mine.rider.s) ? 1 : 0
		for (const n of CHANNELS) {
			this.frame[56 + n] = mix(view.behind.sky[39 + n] ?? 0, view.ahead.sky[39 + n] ?? 0, turned)
			this.frame[91 + n * 4] = view.behind.grass[n] ?? 0
			this.frame[135 + n * 4] = view.ahead.grass[n] ?? 0
			Array.forEach(TONES, (tone, slot) => {
				this.frame[88 + slot * 4 + n] = view.behind.paint[tone * 3 + n] ?? 0
				this.frame[132 + slot * 4 + n] = view.ahead.paint[tone * 3 + n] ?? 0
			})
			for (const tone of HEAVENS) {
				this.frame[176 + tone * 4 + n] = view.behind.sky[tone * 3 + n] ?? 0
				this.frame[228 + tone * 4 + n] = view.ahead.sky[tone * 3 + n] ?? 0
			}
		}
	}

	// The first thing of every picture: what all programs read, in the order of COMMON's Frame, the land's numbers and the picture's size.
	share(world: World, camera: Camera) {
		this.learn(world.land, world.mine.rider.s)
		this.frame.set(camera.clip, 0)
		this.frame.set([...camera.eye, 1], 16)
		this.frame.set([Math.floor(world.time * TICKS) / TICKS, world.time, world.mine.rider.heat, camera.pixels], 20)
		this.frame.set(
			[
				(camera.origin + 1024) % 1024,
				world.mine.rider.x,
				world.mine.rider.s - camera.origin,
				clamp(world.mine.rider.speed() / TOP, 0, 1)
			],
			24
		)
		for (const figure of world.figures) {
			const ground = Number.max(world.land.height(figure.rider.x, figure.rider.s), world.land.water(figure.rider.s))
			const high = figure.rider.y - ground
			// Yours lies where you would come down if you pressed now, and larger from further away: high up you see where you go.
			const isMine = figure === world.mine
			const wide = 1.35 * (isMine ? Number.min(2.2, 1 + high * 0.04) : clamp(1 - high * 0.018, 0.45, 1))
			const s = isMine ? camera.below.s : figure.rider.s
			this.frame.set([figure.rider.x, high, s - camera.origin, wide], 28 + figure.place * 4)
			this.frame.set(scarfOf(figure.place, figure.person), 72 + figure.place * 4)
			this.frame[75 + figure.place * 4] = figure.rider.heat
			this.frame[284 + figure.place] = figure.person
		}
		const pace = world.mine.slow / 60
		this.frame.set([world.mine.rider.vx * pace, world.mine.rider.vy * pace, -world.mine.rider.vs * pace], 280)
		// Two giants at most darken the ground.
		this.frame.set([0, 0, 1e5, 0, 0, 0, 1e5, 0], 44)
		this.frame.set([0, 0, 1e5, 99, 0, 0, 1e5, -1, 0, 0, 1e5, -1], 60)
		pipe(
			world.sight,
			Array.take(2),
			Array.forEach((giant, n) => {
				this.frame.set([giant.x + giant.aside, 0, giant.s - camera.origin, giant.shadow()], 44 + n * 4)
				this.frame.set(
					[
						giant.x + giant.aside,
						giant.y + giant.heart + giant.rise(),
						camera.origin - giant.s + giant.front,
						world.mine.rider.heat
					],
					64 + n * 4
				)
			})
		)
		for (const pieces of Array.filter(world.pieces, one => one.isBurst())) {
			this.frame.set(
				[
					pieces.giant.x + pieces.giant.aside,
					pieces.giant.y + pieces.giant.heart,
					camera.origin - pieces.giant.s + pieces.giant.front,
					pieces.age
				],
				60
			)
		}
		this.colour(world, camera.origin)
		const eye = camera.origin - camera.eye[2]
		this.frame[55] = world.land.water(eye)
		this.frame[59] = world.land.base(eye)
		this.gl.bindBuffer(this.gl.UNIFORM_BUFFER, this.shared)
		this.gl.bufferSubData(this.gl.UNIFORM_BUFFER, 0, this.frame)
		this.gl.viewport(0, 0, camera.width, camera.height)
	}
}
