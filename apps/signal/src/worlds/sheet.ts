// One painted sheet of a world, and its place in the memory of the graphics chip.
import {Array, Function, Match, Number, Option, Schema, pipe} from 'effect'

import {ExternalTexture} from 'three'
import type {Texture, WebGLRenderer} from 'three'

import type {Decoded, Kind} from './lanes.ts'
import type {Job} from './uploads.ts'

import {forRange} from '#rules/math.ts'

// ASTC 4x4, as colour on a screen and as plain numbers.
const PRESSED = {colour: 0x93_d0, plain: 0x93_b0}
// One black block of it.
const BLANK = [252, 253, 255, 255, 255, 255, 255, 255, 0, 0, 0, 0, 0, 0, 0, 0]
// No more than this many bytes go out as one job.
const JOB = 1_048_576
const BRUSH = {layers: 3, levels: 4}

// A box of one level of the memory: where its rows begin and which layers it spans.
type Part = {
	readonly height: number
	readonly layer: number
	readonly layers: number
	readonly level: number
	readonly width: number
	readonly y: number
}

export type Wrap = typeof Wrap.Type
export const Wrap = Schema.Literals(['CLAMP_TO_EDGE', 'MIRRORED_REPEAT', 'REPEAT'])

export type Sheet = {
	// How many samples a slanted look may take.
	readonly anisotropy: number
	readonly height: number
	// 'colour' is a stack of one layer per file, 'brush' one of three layers from one file; the others are single pictures.
	readonly kind: Kind
	readonly show: (texture: Texture) => void
	// Where its layers lie in the file of small tiles; none if it only comes sharp.
	readonly tiles: readonly number[]
	readonly urls: readonly string[]
	readonly width: number
	readonly wrap: Wrap
}

function sizeAt(size: number, level: number) {
	return Number.max(1, Math.floor(size / 2 ** level))
}

export class SheetMemory {
	readonly isPressed: boolean
	readonly sheet: Sheet
	readonly texture: ExternalTexture
	private readonly channels: number
	private readonly format: number
	private readonly gl: WebGL2RenderingContext
	private readonly isStack: boolean
	private readonly memory: WebGLTexture
	private readonly renderer: WebGLRenderer
	private readonly target: number

	constructor(
		renderer: WebGLRenderer,
		gl: WebGL2RenderingContext,
		sheet: Sheet,
		options: {readonly isPressed: boolean}
	) {
		this.renderer = renderer
		this.gl = gl
		this.sheet = sheet
		this.isPressed = options.isPressed && sheet.kind !== 'air' && sheet.kind !== 'brush'
		this.isStack = sheet.kind === 'colour' || sheet.kind === 'brush'
		this.channels = sheet.kind === 'brush' ? 1 : 4
		this.target = this.isStack ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D
		if (this.isPressed) this.format = this.isStack ? PRESSED.colour : PRESSED.plain
		else this.format = sheet.kind === 'brush' ? gl.RED : gl.RGBA
		this.memory = gl.createTexture()
		this.texture = new ExternalTexture(this.memory)
		this.reserve()
	}

	dispose() {
		this.gl.deleteTexture(this.memory)
	}

	// The jobs that bring one layer with all its sizes over, a few rows each.
	jobs(sizes: Decoded[number], layer: number) {
		return Array.flatMap(sizes, (bytes, level) => {
			const height = sizeAt(this.sheet.height, level)
			const width = sizeAt(this.sheet.width, level)
			// A pressed picture is made of rows of blocks, four pixels high.
			const tall = this.isPressed ? 4 : 1
			const row = this.isPressed ? Math.ceil(width / 4) * 16 : width * this.channels
			const most = Math.ceil(height / tall)
			const step = Number.max(1, Math.floor(JOB / row))
			return Array.makeBy(Math.ceil(most / step), index => {
				const from = index * step
				const count = Number.min(step, most - from)
				const part = {
					height: Number.min(count * tall, height - from * tall),
					layer,
					layers: 1,
					level,
					width,
					y: from * tall
				}
				return {
					run: () => {
						this.bind()
						this.write(part, bytes.subarray(from * row, (from + count) * row))
					},
					size: count * row
				} satisfies Job
			})
		})
	}

	private bind() {
		const state: WebGLRenderer['state'] = this.renderer.state
		state.bindTexture(this.target, this.memory, this.gl.TEXTURE0)
		state.pixelStorei(this.gl.UNPACK_FLIP_Y_WEBGL, false)
		state.pixelStorei(this.gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
		state.pixelStorei(this.gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, this.gl.NONE)
		state.pixelStorei(this.gl.UNPACK_ALIGNMENT, 1)
	}

	// Takes the memory and writes to every part of it once, or the first strip of a large picture would pay for all of it.
	private reserve() {
		const gl: WebGL2RenderingContext = this.gl
		const sheet = this.sheet
		const levels = pipe(
			Match.value(sheet.kind),
			Match.when('sky', Function.constant(1)),
			Match.when('brush', () => BRUSH.levels),
			Match.orElse(() => Number.increment(Math.floor(Math.log2(Number.max(sheet.width, sheet.height)))))
		)
		const layers = sheet.kind === 'brush' ? BRUSH.layers : sheet.urls.length
		this.bind()
		if (this.isStack) {
			const plain = sheet.kind === 'brush' ? gl.R8 : gl.SRGB8_ALPHA8
			gl.texStorage3D(this.target, levels, this.isPressed ? this.format : plain, sheet.width, sheet.height, layers)
		} else {
			gl.texStorage2D(this.target, levels, this.isPressed ? this.format : gl.RGBA8, sheet.width, sheet.height)
		}
		const blank = Uint8Array.from({length: 16 * layers}, (_, index) => (this.isPressed ? (BLANK[index % 16] ?? 0) : 0))
		const side = this.isPressed ? 4 : 1
		forRange(0, levels, level => {
			const height = Number.min(side, sizeAt(sheet.height, level))
			const width = Number.min(side, sizeAt(sheet.width, level))
			this.write({height, layer: 0, layers, level, width, y: 0}, blank)
		})
		gl.texParameteri(this.target, gl.TEXTURE_MIN_FILTER, levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
		gl.texParameteri(this.target, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
		gl.texParameteri(this.target, gl.TEXTURE_WRAP_S, gl[sheet.wrap])
		gl.texParameteri(this.target, gl.TEXTURE_WRAP_T, gl[sheet.wrap])
		const slant = Option.fromNullOr(gl.getExtension('EXT_texture_filter_anisotropic'))
		for (const one of Array.fromOption(slant)) {
			gl.texParameterf(this.target, one.TEXTURE_MAX_ANISOTROPY_EXT, sheet.anisotropy)
		}
	}

	private write(part: Part, bytes: Uint8Array<ArrayBuffer>) {
		const gl: WebGL2RenderingContext = this.gl
		if (this.isStack && this.isPressed) {
			gl.compressedTexSubImage3D(
				this.target,
				part.level,
				0,
				part.y,
				part.layer,
				part.width,
				part.height,
				part.layers,
				this.format,
				bytes
			)
		} else if (this.isStack) {
			gl.texSubImage3D(
				this.target,
				part.level,
				0,
				part.y,
				part.layer,
				part.width,
				part.height,
				part.layers,
				this.format,
				gl.UNSIGNED_BYTE,
				bytes
			)
		} else if (this.isPressed) {
			gl.compressedTexSubImage2D(this.target, part.level, 0, part.y, part.width, part.height, this.format, bytes)
		} else {
			gl.texSubImage2D(
				this.target,
				part.level,
				0,
				part.y,
				part.width,
				part.height,
				this.format,
				gl.UNSIGNED_BYTE,
				bytes
			)
		}
	}
}
