// A pile of blocks on the graphics card: its faces, the pen's strokes along them, and the skin round what is round.
import {Array, Number, Schema, Struct} from 'effect'

import {STROKE, VERTEX} from '#shape/pile.ts'
import type {Pile, Strokes, Vertices} from '#shape/pile.ts'

// How many straight pieces one stroke of the pen bends through.
const PARTS = 10

const STROKE_FIELDS = [
	[1, 3, 0],
	[2, 3, 12],
	[3, 3, 24],
	[4, 3, 36],
	[5, 2, 48],
	[6, 4, 56]
] as const

export type Use = typeof Use.Type
export const Use = Schema.Literals(['moving', 'still'])

function meshFields(gl: WebGL2RenderingContext) {
	const fields = [
		[0, 3, gl.FLOAT, 0],
		[1, 4, gl.BYTE, 12],
		[2, 4, gl.SHORT, 16],
		[3, 2, gl.FLOAT, 24],
		[4, 4, gl.FLOAT, 32]
	] as const
	for (const field of fields) {
		gl.enableVertexAttribArray(field[0])
		gl.vertexAttribPointer(field[0], field[1], field[2], field[2] !== gl.FLOAT, VERTEX, field[3])
	}
}

// Faces, written once or anew in every picture.
export class Mesh {
	count = 0
	private readonly gl: WebGL2RenderingContext
	private readonly vao: WebGLVertexArrayObject
	private readonly buffer: WebGLBuffer
	private readonly use: Use
	private room = 0

	constructor(gl: WebGL2RenderingContext, use: Use) {
		this.gl = gl
		this.use = use
		this.vao = gl.createVertexArray()
		this.buffer = gl.createBuffer()
		gl.bindVertexArray(this.vao)
		gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
		meshFields(gl)
	}

	send(lists: readonly Vertices[]) {
		const bytes = Array.map(lists, list => list.used())
		const size = Number.sumAll(Array.map(bytes, Struct.get('length')))
		this.count = size / VERTEX
		this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.buffer)
		if (size > this.room) {
			this.room = this.use === 'still' ? size : size * 1.5
			this.gl.bufferData(
				this.gl.ARRAY_BUFFER,
				Math.ceil(this.room),
				this.use === 'still' ? this.gl.STATIC_DRAW : this.gl.DYNAMIC_DRAW
			)
		}
		Array.reduce(bytes, 0, (at: number, part) => {
			this.gl.bufferSubData(this.gl.ARRAY_BUFFER, at, part)
			return at + part.length
		})
	}

	draw(from = 0, count = this.count) {
		if (count <= 0) return
		this.gl.bindVertexArray(this.vao)
		this.gl.drawArrays(this.gl.TRIANGLES, from, count)
	}

	dispose() {
		this.gl.deleteVertexArray(this.vao)
		this.gl.deleteBuffer(this.buffer)
	}
}

// The same few corners for every stroke or square, as the first thing each of them reads.
export function stripOf(gl: WebGL2RenderingContext, corners: readonly number[]) {
	const vao = gl.createVertexArray()
	const buffer = gl.createBuffer()
	gl.bindVertexArray(vao)
	gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
	gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(corners), gl.STATIC_DRAW)
	gl.enableVertexAttribArray(0)
	gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
	return {buffer, vao}
}

// Room for corners that are written anew while it plays: how many numbers each of their fields has.
export function streamOf(gl: WebGL2RenderingContext, corners: number, fields: readonly number[]) {
	const vao = gl.createVertexArray()
	const buffer = gl.createBuffer()
	const size = Number.sumAll(fields) * 4
	gl.bindVertexArray(vao)
	gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
	gl.bufferData(gl.ARRAY_BUFFER, corners * size, gl.DYNAMIC_DRAW)
	Array.forEach(fields, (n, i) => {
		gl.enableVertexAttribArray(i)
		gl.vertexAttribPointer(i, n, gl.FLOAT, false, size, Number.sumAll(Array.take(fields, i)) * 4)
	})
	return {buffer, vao}
}

export class Pens {
	private count = 0
	private room = 0
	private readonly gl: WebGL2RenderingContext
	private readonly vao: WebGLVertexArrayObject
	private readonly ribbon: WebGLBuffer
	private readonly buffer: WebGLBuffer
	private readonly use: Use
	private readonly corners: number

	constructor(gl: WebGL2RenderingContext, use: Use, parts = PARTS) {
		this.gl = gl
		this.use = use
		this.corners = Number.increment(parts) * 2
		const strip = stripOf(
			gl,
			Array.flatMap(Array.range(0, parts), i => [i / parts, -1, i / parts, 1])
		)
		this.vao = strip.vao
		this.ribbon = strip.buffer
		this.buffer = gl.createBuffer()
		gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
		for (const field of STROKE_FIELDS) {
			gl.enableVertexAttribArray(field[0])
			gl.vertexAttribPointer(field[0], field[1], gl.FLOAT, false, STROKE * 4, field[2])
			gl.vertexAttribDivisor(field[0], 1)
		}
	}

	send(strokes: Strokes) {
		const bytes = strokes.used()
		this.count = strokes.n
		this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.buffer)
		if (bytes.length > this.room) {
			this.room = this.use === 'still' ? bytes.length : bytes.length * 1.5
			this.gl.bufferData(
				this.gl.ARRAY_BUFFER,
				Math.ceil(this.room),
				this.use === 'still' ? this.gl.STATIC_DRAW : this.gl.DYNAMIC_DRAW
			)
		}
		this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, bytes)
	}

	draw() {
		if (this.count === 0) return
		this.gl.bindVertexArray(this.vao)
		this.gl.drawArraysInstanced(this.gl.TRIANGLE_STRIP, 0, this.corners, this.count)
	}

	dispose() {
		this.gl.deleteVertexArray(this.vao)
		this.gl.deleteBuffer(this.ribbon)
		this.gl.deleteBuffer(this.buffer)
	}
}

export class Model {
	readonly mesh: Mesh
	readonly pens: Pens
	private round = 0

	constructor(gl: WebGL2RenderingContext, ...piles: readonly Pile[]) {
		this.mesh = new Mesh(gl, 'still')
		this.pens = new Pens(gl, 'still')
		for (const pile of piles) this.send(pile)
	}

	send(pile: Pile) {
		this.mesh.send([pile.round, pile.flat])
		this.round = pile.round.n
		this.pens.send(pile.strokes)
	}

	// The round things come first, so that their skin is the head of the same list.
	drawSkin() {
		this.mesh.draw(0, this.round)
	}

	dispose() {
		this.mesh.dispose()
		this.pens.dispose()
	}
}
