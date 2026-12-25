// Dynamic instanced primitives (tubes, balls, boxes), cloth strips, and flat strokes for weapons, effects, rubble, and slashes.
import {Array, Number, Struct, Tuple} from 'effect'

import {Solid} from './court.ts'

import {add, cross, len, mul, sub, unit} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const CAP = 512
const FLAT_MAX = 8000
const X_UNIT: Vec3 = [1, 0, 0]
const Y_UNIT: Vec3 = [0, 1, 0]
const Z_UNIT: Vec3 = [0, 0, 1]

export const K = {
	black: 1,
	concrete: 0,
	edge: 5,
	gash: 12,
	hair: 7,
	pale: 2,
	red: 8,
	scarf: 10,
	skin: 3,
	steel: 4
} as const

type ShapeVertex = readonly [Vec3, Vec3, readonly [number, number, number, number]]

class InstancedShape {
	readonly ibo: WebGLBuffer
	readonly indexCount: number
	readonly instBuf: WebGLBuffer
	readonly instances: Float32Array<ArrayBuffer>
	readonly vao: WebGLVertexArrayObject
	readonly vbos: readonly WebGLBuffer[]
	n = 0

	constructor(gl: WebGL2RenderingContext, verts: readonly ShapeVertex[], indices: readonly number[]) {
		const pos = new Float32Array(verts.length * 3)
		const nrm = new Float32Array(verts.length * 3)
		const how = new Float32Array(verts.length * 4)
		Array.forEach(verts, (v, i) => {
			pos[i * 3] = v[0][0]
			pos[Number.increment(i * 3)] = v[0][1]
			pos[i * 3 + 2] = v[0][2]
			nrm[i * 3] = v[1][0]
			nrm[Number.increment(i * 3)] = v[1][1]
			nrm[i * 3 + 2] = v[1][2]
			how[i * 4] = v[2][0]
			how[Number.increment(i * 4)] = v[2][1]
			how[i * 4 + 2] = v[2][2]
			how[i * 4 + 3] = v[2][3]
		})
		this.vao = gl.createVertexArray()
		this.ibo = gl.createBuffer()
		this.instBuf = gl.createBuffer()
		this.indexCount = indices.length

		gl.bindVertexArray(this.vao)
		this.vbos = Array.map(
			[Tuple.make(pos, 3, 0), Tuple.make(nrm, 3, 1), Tuple.make(how, 4, 2)] satisfies readonly (readonly [
				Float32Array<ArrayBuffer>,
				number,
				number
			])[],
			attr => {
				const b = gl.createBuffer()
				gl.bindBuffer(gl.ARRAY_BUFFER, b)
				gl.bufferData(gl.ARRAY_BUFFER, attr[0], gl.STATIC_DRAW)
				gl.enableVertexAttribArray(attr[2])
				gl.vertexAttribPointer(attr[2], attr[1], gl.FLOAT, false, 0, 0)
				return b
			}
		)

		this.instances = new Float32Array(CAP * 16)
		gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf)
		gl.bufferData(gl.ARRAY_BUFFER, this.instances, gl.DYNAMIC_DRAW)
		for (const k of [0, 1, 2, 3]) {
			const loc = 3 + k
			gl.enableVertexAttribArray(loc)
			gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, 64, k * 16)
			gl.vertexAttribDivisor(loc, 1)
		}

		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo)
		gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW)
		// oxlint-disable-next-line unicorn/no-null -- WebGL unbind requires null
		gl.bindVertexArray(null)
	}

	reset() {
		this.n = 0
	}

	writeBasis(o: Vec3, X: Vec3, Y: Vec3, Z: Vec3) {
		if (this.n >= CAP) return -1
		const i = this.n * 16
		this.n = Number.increment(this.n)
		this.instances[i] = o[0]
		this.instances[Number.increment(i)] = o[1]
		this.instances[i + 2] = o[2]
		this.instances[i + 4] = X[0]
		this.instances[i + 5] = X[1]
		this.instances[i + 6] = X[2]
		this.instances[i + 8] = Y[0]
		this.instances[i + 9] = Y[1]
		this.instances[i + 10] = Y[2]
		this.instances[i + 12] = Z[0]
		this.instances[i + 13] = Z[1]
		this.instances[i + 14] = Z[2]
		return i
	}

	writeMeta(i: number, kindWithBoss: number, tp: number, seed: number, top: number) {
		if (i < 0) return
		this.instances[i + 3] = kindWithBoss
		this.instances[i + 7] = tp
		this.instances[i + 11] = seed
		this.instances[i + 15] = top
	}

	upload(gl: WebGL2RenderingContext) {
		if (this.n === 0) return
		gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf)
		gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.instances.subarray(0, this.n * 16))
	}

	draw(gl: WebGL2RenderingContext) {
		if (this.n === 0) return
		gl.bindVertexArray(this.vao)
		gl.drawElementsInstanced(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_SHORT, 0, this.n)
	}

	dispose(gl: WebGL2RenderingContext) {
		gl.deleteVertexArray(this.vao)
		gl.deleteBuffer(this.ibo)
		gl.deleteBuffer(this.instBuf)
		for (const b of this.vbos) gl.deleteBuffer(b)
	}
}

function tubeRing(n: number, y: number) {
	return Array.makeBy(Number.increment(n), i => {
		const a = (i / n) * 6.28318
		const s = Math.sin(a)
		const c = Math.cos(a)
		return Tuple.make(Tuple.make(s, y, c), Tuple.make(s, 0, c), Tuple.make(a, 1, 0, 1))
	})
}

function tubeCap(n: number, y: number) {
	const ny = Number.decrement(y * 2)
	return [
		Tuple.make(Tuple.make(0, y, 0), Tuple.make(0, ny, 0), Tuple.make(0, 1, 0, 1)),
		...Array.makeBy(Number.increment(n), i => {
			const a = (i / n) * 6.28318
			return Tuple.make(Tuple.make(Math.sin(a), y, Math.cos(a)), Tuple.make(0, ny, 0), Tuple.make(a, 1, 0, 1))
		})
	]
}

function boxAxisCoord(axis: number, k: number, u: number, s: number, corner: readonly [number, number]) {
	if (k === axis) return s
	return u === axis ? corner[0] : corner[1]
}

function boxTexCoord(axis: number, value: number) {
	return axis === 1 ? value * 0.5 + 0.5 : value
}

export class Parts {
	readonly cloth: Solid
	boss = 0
	private seed = 0

	private readonly tube: InstancedShape
	private readonly ballShape: InstancedShape
	private readonly boxShape: InstancedShape
	private readonly shapes: readonly InstancedShape[]
	private readonly gl: WebGL2RenderingContext
	private readonly flatPos = new Float32Array(FLAT_MAX * 3)
	private readonly flatCol = new Float32Array(FLAT_MAX * 3)
	private readonly flatVao: WebGLVertexArrayObject
	private readonly flatPosBuf: WebGLBuffer
	private readonly flatColBuf: WebGLBuffer
	private flatCount = 0

	constructor(gl: WebGL2RenderingContext) {
		this.gl = gl

		const tubeSegs = 9
		const cap0Base = Number.increment(tubeSegs) * 2
		const cap1Base = cap0Base + tubeSegs + 2
		this.tube = new InstancedShape(
			gl,
			[...tubeRing(tubeSegs, 0), ...tubeRing(tubeSegs, 1), ...tubeCap(tubeSegs, 0), ...tubeCap(tubeSegs, 1)],
			[
				...Array.flatMap(Array.range(0, Number.decrement(tubeSegs)), i => [
					i,
					Number.increment(i),
					Number.increment(i + tubeSegs),
					Number.increment(i),
					i + tubeSegs + 2,
					Number.increment(i + tubeSegs)
				]),
				...Array.flatMap(Array.range(0, Number.decrement(tubeSegs)), i => [
					cap0Base,
					cap0Base + 2 + i,
					Number.increment(cap0Base) + i
				]),
				...Array.flatMap(Array.range(0, Number.decrement(tubeSegs)), i => [
					cap1Base,
					Number.increment(cap1Base) + i,
					cap1Base + 2 + i
				])
			]
		)

		const ballN = 12
		const ballM = 8
		const ballW = Number.increment(ballN)
		this.ballShape = new InstancedShape(
			gl,
			Array.flatMap(Array.range(0, ballM), j =>
				Array.map(Array.range(0, ballN), i => {
					const e = -Math.PI / 2 + (j / ballM) * Math.PI
					const a = (i / ballN) * 6.28318
					const q = Math.cos(e)
					const y = Math.sin(e)
					const s = Math.sin(a) * q
					const c = Math.cos(a) * q
					return Tuple.make(
						Tuple.make(s, y * 0.5 + 0.5, c),
						Tuple.make(s, y * 2, c),
						Tuple.make(a, y * 0.5 + 0.5, 0, 1)
					)
				})
			),
			Array.flatMap(Array.range(0, Number.decrement(ballM)), j =>
				Array.flatMap(Array.range(0, Number.decrement(ballN)), i => {
					const a = j * ballW + i
					return [a, Number.increment(a), a + ballW, Number.increment(a), Number.increment(a + ballW), a + ballW]
				})
			)
		)

		const boxAxes: readonly (readonly [number, number, number])[] = [
			[0, 2, 1],
			[1, 0, 2],
			[2, 0, 1]
		]
		const boxCorners: readonly (readonly [number, number])[] = [
			[-1, -1],
			[1, -1],
			[1, 1],
			[-1, 1]
		]
		const boxFaces = Array.flatMap(boxAxes, axis =>
			Array.map([-1, 1] as const, s => {
				const k = axis[0]
				const u = axis[1]
				const w = axis[2]
				return {
					cw: (k === 0) === s > 0,
					faceVerts: Array.map(boxCorners, corner =>
						Tuple.make(
							Tuple.make(
								boxAxisCoord(0, k, u, s, corner),
								boxAxisCoord(1, k, u, s, corner) * 0.5 + 0.5,
								boxAxisCoord(2, k, u, s, corner)
							) satisfies Vec3,
							Tuple.make(k === 0 ? s : 0, k === 1 ? s : 0, k === 2 ? s : 0) satisfies Vec3,
							Tuple.make(boxTexCoord(u, corner[0]), boxTexCoord(w, corner[1]), u, w)
						)
					)
				}
			})
		)
		this.boxShape = new InstancedShape(
			gl,
			Array.flatMap(boxFaces, Struct.get('faceVerts')),
			Array.flatMap(boxFaces, (f, fi) => {
				const b = fi * 4
				return f.cw
					? [b, b + 2, Number.increment(b), b, b + 3, b + 2]
					: [b, Number.increment(b), b + 2, b, b + 2, b + 3]
			})
		)

		this.shapes = [this.tube, this.ballShape, this.boxShape]
		this.cloth = new Solid(1600)
		this.cloth.attach(gl)

		const vao = gl.createVertexArray()
		const pBuf = gl.createBuffer()
		const cBuf = gl.createBuffer()
		gl.bindVertexArray(vao)
		gl.bindBuffer(gl.ARRAY_BUFFER, pBuf)
		gl.bufferData(gl.ARRAY_BUFFER, this.flatPos, gl.DYNAMIC_DRAW)
		gl.enableVertexAttribArray(0)
		gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0)
		gl.bindBuffer(gl.ARRAY_BUFFER, cBuf)
		gl.bufferData(gl.ARRAY_BUFFER, this.flatCol, gl.DYNAMIC_DRAW)
		gl.enableVertexAttribArray(1)
		gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0)
		// oxlint-disable-next-line unicorn/no-null -- WebGL unbind requires null
		gl.bindVertexArray(null)
		this.flatVao = vao
		this.flatPosBuf = pBuf
		this.flatColBuf = cBuf
	}

	begin() {
		for (const s of this.shapes) s.reset()
		this.cloth.clear()
		this.flatCount = 0
		this.seed = 0
		this.boss = 0
	}

	seg(a: Vec3, b: Vec3, ra: number, rb: number, k: number) {
		const d = sub(b, a)
		const e = unit(d)
		const rawX = cross(Z_UNIT, e)
		const X = unit(len(rawX) < 0.05 ? cross([1, 0, 0.1], e) : rawX)
		const slot = this.tube.writeBasis(a, mul(X, ra), d, mul(cross(e, X), ra))
		if (slot >= 0) {
			this.seed += 1.37
			this.tube.writeMeta(slot, k + this.boss, rb / ra, this.seed, 1)
		}
	}

	ball(c: Vec3, x: number, y: number, z: number, k: number) {
		const slot = this.ballShape.writeBasis(add(c, Y_UNIT, -y), mul(X_UNIT, x), mul(Y_UNIT, y * 2), mul(Z_UNIT, z))
		if (slot >= 0) {
			this.seed += 1.37
			this.ballShape.writeMeta(slot, k + this.boss, 1, this.seed, 1)
		}
	}

	// oxlint-disable-next-line eslint/max-params -- external callers in play.ts and cast.ts pass box geometry positionally
	box(c: Vec3, X: Vec3, Y: Vec3, Z: Vec3, x: number, y: number, z: number, k: number, tp = 1, top = 1) {
		const slot = this.boxShape.writeBasis(add(c, Y, -y), mul(X, x), mul(Y, y * 2), mul(Z, z))
		if (slot >= 0) {
			this.seed += 1.37
			this.boxShape.writeMeta(slot, k + this.boss, tp, this.seed, top)
		}
	}

	tri(a: Vec3, b: Vec3, c: Vec3, col: Vec3) {
		if (this.flatCount > FLAT_MAX - 3) return
		const base = this.flatCount * 3
		this.flatPos[base] = a[0]
		this.flatPos[Number.increment(base)] = a[1]
		this.flatPos[base + 2] = a[2]
		this.flatPos[base + 3] = b[0]
		this.flatPos[base + 4] = b[1]
		this.flatPos[base + 5] = b[2]
		this.flatPos[base + 6] = c[0]
		this.flatPos[base + 7] = c[1]
		this.flatPos[base + 8] = c[2]
		this.flatCol[base] = col[0]
		this.flatCol[Number.increment(base)] = col[1]
		this.flatCol[base + 2] = col[2]
		this.flatCol[base + 3] = col[0]
		this.flatCol[base + 4] = col[1]
		this.flatCol[base + 5] = col[2]
		this.flatCol[base + 6] = col[0]
		this.flatCol[base + 7] = col[1]
		this.flatCol[base + 8] = col[2]
		this.flatCount += 3
	}

	end() {
		for (const s of this.shapes) s.upload(this.gl)
		this.cloth.upload()
		if (this.flatCount > 0) {
			this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.flatPosBuf)
			this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, this.flatPos.subarray(0, this.flatCount * 3))
			this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.flatColBuf)
			this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, this.flatCol.subarray(0, this.flatCount * 3))
		}
	}

	drawInstanced() {
		for (const s of this.shapes) s.draw(this.gl)
	}

	drawFlat() {
		if (this.flatCount === 0) return
		this.gl.bindVertexArray(this.flatVao)
		this.gl.drawArrays(this.gl.TRIANGLES, 0, this.flatCount)
	}

	dispose() {
		for (const s of this.shapes) s.dispose(this.gl)
		this.cloth.dispose()
		this.gl.deleteVertexArray(this.flatVao)
		this.gl.deleteBuffer(this.flatPosBuf)
		this.gl.deleteBuffer(this.flatColBuf)
	}
}
