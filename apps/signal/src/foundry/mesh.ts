import {MutableList, Number} from 'effect'

export type Cel = readonly [number, number, number, number, number, number, number, number]
export type Batch = {
	data: Float32Array
	far: boolean
	fx: Cel[]
	index: Uint32Array
	radius: number
	x: number
	z: number
}

// Scratch space shared by all the chunks. Only the occupied prefix survives a flush.
export class Mason {
	private vertices = new Float32Array(65_536)
	private triangles = new Uint32Array(65_536)
	length = 0
	private used = 0
	readonly fx = MutableList.make<Cel>()
	point(p: readonly number[], c: number, m: number, uv: readonly [number, number]) {
		const [u, b] = uv
		const k = this.length
		if (k + 9 > this.vertices.length) {
			const buffer = new Float32Array(this.vertices.length * 2)
			buffer.set(this.vertices)
			this.vertices = buffer
		}

		this.vertices[k] = p[0] ?? 0
		this.vertices[Number.increment(k)] = p[1] ?? 0
		this.vertices[k + 2] = p[2] ?? 0
		this.vertices[k + 3] = Math.floor(c / 65_536) / 255
		this.vertices[k + 4] = (Math.floor(c / 256) % 256) / 255
		this.vertices[k + 5] = (c % 256) / 255
		this.vertices[k + 6] = m
		this.vertices[k + 7] = u
		this.vertices[k + 8] = b
		this.length += 9
	}
	faces(...indices: number[]) {
		if (this.used + indices.length > this.triangles.length) {
			const buffer = new Uint32Array(this.triangles.length * 2)
			buffer.set(this.triangles)
			this.triangles = buffer
		}
		this.triangles.set(indices, this.used)
		this.used += indices.length
	}
	batch(x: number, z: number, radius: number, options: {far: boolean}) {
		const vertices = new Float32Array(this.vertices.subarray(0, this.length))
		const index = new Uint32Array(this.triangles.subarray(0, this.used))
		this.length = 0
		this.used = 0
		return {data: vertices, far: options.far, fx: MutableList.takeAll(this.fx), index, radius, x, z}
	}
}
