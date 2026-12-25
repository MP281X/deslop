// What every shader shares, once a picture: eye, light, weather, lamps and the ink on the ground, as one uniform block.
import {Array, Function, Number, Option, Record, Schema, String, Tuple, pipe} from 'effect'

import type {Vec3} from '#rules/math.ts'

export const LAMPS = 5
export const ZONES = 8
// Fixed texture units, so that no pass can bind over another's.
export const UNIT = {
	air: 3,
	bones: 8,
	clouds: 4,
	height: 6,
	mirror: 7,
	moving: 2,
	noise: 0,
	paint: 5,
	still: 1
} as const

export type Unit = typeof Unit.Type
const Unit = Schema.Literals(Record.keys(UNIT))

// Each word takes whole vec4 slots: that is the one layout every driver agrees on.
const LAYOUT = [
	['uView', 4, 'mat4'],
	['uUnview', 4, 'mat4'],
	['uStillM', 4, 'mat4'],
	['uMovingM', 4, 'mat4'],
	['uMirrorM', 4, 'mat4'],
	['uEye', 1, 'xyz'],
	['uSun', 1, 'xyz'],
	['uTear', 1, 'xyzw'],
	['uRes', 1, 'xy'],
	['uDpr', 1, 'x'],
	['uStyle', 1, 'x'],
	['uSunC', 1, 'xyz'],
	['uHalf', 1, 'xyz'],
	['uShade', 1, 'xyz'],
	['uDeep', 1, 'xyz'],
	['uFog', 1, 'xyz'],
	['uInkC', 1, 'xyz'],
	['uS0', 1, 'xyz'],
	['uS1', 1, 'xyz'],
	['uS2', 1, 'xyz'],
	['uC0', 1, 'xyz'],
	['uC1', 1, 'xyz'],
	['uMe', 1, 'xyz'],
	['uGo', 1, 'x'],
	['uNight', 1, 'x'],
	['uRain', 1, 'x'],
	['uFogK', 1, 'x'],
	['uT', 1, 'x'],
	['uAir', 1, 'x'],
	['uPen', 1, 'x'],
	['uLens', 1, 'xyzw'],
	['uLamp', LAMPS, 'array'],
	['uLampC', LAMPS, 'array'],
	['uZones', ZONES, 'array'],
	['uZoneRed', ZONES, 'array']
] as const

export type WorldWord = typeof WorldWord.Type
export const WorldWord = Schema.Literals(Array.map(LAYOUT, field => field[0]))

const STARTS = Array.map(LAYOUT, (_, i) =>
	pipe(
		LAYOUT,
		Array.take(i),
		Array.map(field => field[1]),
		Number.sumAll
	)
)

const SLOTS = Number.sumAll(Array.map(LAYOUT, field => field[1]))

const START_OF: Readonly<Record<string, number>> = Record.fromEntries(
	Array.map(LAYOUT, (field, i) => Tuple.make(field[0], (STARTS[i] ?? 0) * 4))
)

function declare(field: readonly [string, number, string]) {
	if (field[2] === 'mat4') return `mat4 ${field[0]};`
	return field[2] === 'array' ? `vec4 ${field[0]}[${field[1]}];` : `vec4 ${field[0]}_;`
}

function shorten(field: readonly [string, number, string]) {
	return field[2] === 'mat4' || field[2] === 'array' ? '' : `#define ${field[0]} ${field[0]}_.${field[2]}`
}

export const WORLD_GLSL = `#version 300 es
precision highp float;precision highp int;precision highp sampler2D;precision highp sampler2DShadow;
layout(std140) uniform World{${pipe(LAYOUT, Array.map(declare), Array.join(''))}};
${pipe(LAYOUT, Array.map(shorten), Array.join('\n'))}
`

export class World {
	readonly values = new Float32Array(SLOTS * 4)
	private readonly gl: WebGL2RenderingContext
	private readonly buffer: WebGLBuffer

	constructor(gl: WebGL2RenderingContext) {
		this.gl = gl
		this.buffer = gl.createBuffer()
		gl.bindBuffer(gl.UNIFORM_BUFFER, this.buffer)
		gl.bufferData(gl.UNIFORM_BUFFER, this.values.byteLength, gl.DYNAMIC_DRAW)
	}

	set(word: WorldWord, values: ArrayLike<number>, slot = 0) {
		this.values.set(values, (START_OF[word] ?? 0) + slot * 4)
	}

	one(word: WorldWord) {
		return this.values[START_OF[word] ?? 0] ?? 0
	}

	three(word: WorldWord) {
		const i = START_OF[word] ?? 0
		return Tuple.make(this.values[i] ?? 0, this.values[Number.increment(i)] ?? 0, this.values[i + 2] ?? 0)
	}

	send() {
		this.gl.bindBuffer(this.gl.UNIFORM_BUFFER, this.buffer)
		this.gl.bufferData(this.gl.UNIFORM_BUFFER, this.values, this.gl.DYNAMIC_DRAW)
		this.gl.bindBufferBase(this.gl.UNIFORM_BUFFER, 0, this.buffer)
	}

	// Ties a new program to the block and its samplers to their units.
	join(program: WebGLProgram) {
		const block = this.gl.getUniformBlockIndex(program, 'World')
		if (block !== this.gl.INVALID_INDEX) this.gl.uniformBlockBinding(program, block, 0)
		this.gl.useProgram(program)
		for (const unit of Record.toEntries(UNIT)) {
			pipe(
				this.gl.getUniformLocation(program, `t_${unit[0]}`),
				Option.fromNullishOr,
				Option.map(found => {
					this.gl.uniform1i(found, unit[1])
				})
			)
		}
	}

	bind(unit: Unit, texture: WebGLTexture) {
		this.gl.activeTexture(this.gl.TEXTURE0 + UNIT[unit])
		this.gl.bindTexture(this.gl.TEXTURE_2D, texture)
	}

	dispose() {
		this.gl.deleteBuffer(this.buffer)
	}
}

export function hexColour(text: string): Vec3 {
	const whole = Option.getOrElse(Number.parse(`0x${String.takeRight(text, 6)}`), Function.constant(0))
	const red = Math.floor(whole / 65_536)
	const green = Math.floor(whole / 256) % 256
	return [red / 255, green / 255, (whole % 256) / 255]
}
