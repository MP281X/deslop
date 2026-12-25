// The graphics chip, and the little of WebGL a look needs. One for the page: every look shares it, the land's numbers and the clay.
import {Array, Function, HashSet, MutableHashMap, Number, Option, Predicate, String, pipe} from 'effect'

import type {Camera} from '#game/camera.ts'
import {TOP} from '#game/rider.ts'
import {TICKS} from '#game/world.ts'
import type {World} from '#game/world.ts'
import type {Ground, Stretch} from '#land/ground.ts'
import {LAND} from '#land/list.ts'
import {CLOTHES} from '#rig/colours.ts'
import type {Figures, Skin} from '#rig/figures.ts'
import {clamp} from '#rig/space.ts'

// How many numbers every program can read, see COMMON in paint.ts.
const FRAME = 88
// The land's numbers, half a metre apart, in a ring of 1024 metres: a row for each shape of land, written 32 metres at a time.
const RING = 2048
const STRIP = 64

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
		this.give('prof', place => {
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
	readonly outside: number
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
			outside: shape.outside,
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
	private readonly strip = new Float32Array(STRIP)
	private known = -1e9
	private stretches: readonly Stretch[] = []
	private lie = ''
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
		gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R32F, RING, LAND.length)
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
		Array.forEach(CLOTHES, (clothes, place) => {
			this.frame.set(clothes.subarray(33, 36), 72 + place * 4)
		})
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

	// The land from a little behind this place to as far as one can see. Shapes that are off are written too, so turning one on shows at once.
	private learn(s: number, land: Ground) {
		if (this.stretches !== land.stretches) {
			if (this.lie !== land.lie()) this.known = -1e9
			this.stretches = land.stretches
			this.lie = land.lie()
		}
		const from = Math.floor(((s - 90) * 2) / STRIP)
		const to = Math.floor(((s + 640) * 2) / STRIP)
		if (!Number.between(this.known, {maximum: to + 6, minimum: from})) this.known = Number.decrement(from)
		if (this.known >= to) return
		this.gl.activeTexture(this.gl.TEXTURE1)
		this.gl.bindTexture(this.gl.TEXTURE_2D, this.ring)
		while (this.known < to) {
			this.known += 1
			const at = this.known * STRIP
			Array.forEach(LAND, (shape, row) => {
				this.strip.set(land.profile(shape, at / 2, STRIP))
				this.gl.texSubImage2D(
					this.gl.TEXTURE_2D,
					0,
					((at % RING) + RING) % RING,
					row,
					STRIP,
					1,
					this.gl.RED,
					this.gl.FLOAT,
					this.strip
				)
			})
		}
	}

	// The first thing of every picture: what all programs read, in the order of COMMON's Frame, the land's numbers and the picture's size.
	share(world: World, camera: Camera) {
		this.learn(world.mine.rider.s, world.land)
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
			const high = figure.rider.y - world.land.height(figure.rider.x, figure.rider.s)
			const wide = 1.35 * clamp(1 - high * 0.018, 0.45, 1)
			this.frame.set([figure.rider.x, high, figure.rider.s - camera.origin, wide], 28 + figure.place * 4)
			this.frame[75 + figure.place * 4] = figure.rider.heat
		}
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
		this.frame.set([0, 0, 0, 0, 0, 1e6, 1e6, 1e6], 52)
		pipe(
			world.land.stretches,
			// What the next one has replaced behind the camera makes room.
			Array.dropWhile(
				(_, n) => (world.land.stretches[Number.increment(n)]?.from ?? Infinity) < world.mine.rider.s - 140
			),
			Array.take(4),
			Array.forEach((stretch, n) => {
				const on = HashSet.fromIterable(stretch.shapes)
				this.frame[52 + n] = Array.reduce(LAND, 0, (mask, shape, bit) =>
					HashSet.has(on, shape) ? mask + 2 ** bit : mask
				)
				this.frame[56 + n] = stretch.from - camera.origin
			})
		)
		this.gl.bindBuffer(this.gl.UNIFORM_BUFFER, this.shared)
		this.gl.bufferSubData(this.gl.UNIFORM_BUFFER, 0, this.frame)
		this.gl.viewport(0, 0, camera.width, camera.height)
	}
}
