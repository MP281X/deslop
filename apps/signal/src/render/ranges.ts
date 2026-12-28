// Pick a single tree scale before any pass. The small overlap keeps a
// previously visible scale until the eye has moved a metre and a half.
import {Number, Function, MutableHashMap, Option, Predicate} from 'effect'

import type {BallTest} from './bundle.ts'
import type {DrawCall, ResidentSlot, ResidentTerrain} from './streams.ts'
import type {Brush} from './tape.ts'

import type {Vec3} from '#rules/math.ts'
import {f32, larger, smaller, u32} from '#rules/math.ts'
import {PACKET} from '#stretch/bounds.ts'

const OWNERS = ['m98', 'm160', 'm214', 'm304', 'm394', 'm484', 'm560', 'm650', 'm740']

export function chooseCountry(areas: MutableHashMap.MutableHashMap<string, ResidentSlot>, eye: Vec3) {
	for (const area of MutableHashMap.values(areas)) {
		for (const layer of area.layers) {
			for (const draw of layer.draws) {
				if (draw.owner >= 0) {
					draw.visible = !MutableHashMap.has(areas, OWNERS[draw.owner] ?? '')
				} else if (draw.from > 0 || draw.to < 1e9) {
					draw.visible = Option.match(draw.c, {
						onNone: Function.constTrue,
						onSome: centre => {
							const d = (area.origin[0] + centre[0] - eye[0]) ** 2 + (area.origin[2] + centre[2] - eye[2]) ** 2
							const extra = draw.visible ? 1.5 : 0
							return d >= larger(0, draw.from - extra) ** 2 && d < (draw.to + extra) ** 2
						}
					})
				}
			}
		}
	}
}

// The same stretch may be seen by the sun, a stamp and the eye in one
// submission. Give each its own contiguous run in a shared index buffer.
export class Ranges {
	private readonly indices = new Uint32Array(3 * 1024 * 1024)
	private readonly gpu: GPUBuffer
	// Grow the few foreground packets down from the other end. Only
	// those need the shader that can cut a window through a bank.
	private bank = this.indices.length
	bankOpen = false
	private sent = 0
	// Metres the eye may go before they are listed anew.
	travel = 0
	private used = 0
	start() {
		return this.used
	}
	constructor(make: (usage: number, source: number) => GPUBuffer) {
		this.gpu = make(GPUBufferUsage.INDEX, this.indices.byteLength)
	}
	begin() {
		this.used = 0
		this.sent = 0
	}
	append(layer: ResidentTerrain, draw: DrawCall) {
		if (Option.isNone(layer.index) || this.used + draw.count > this.bank) return false
		this.copy(layer, draw.first, draw.first + draw.count)
		return true
	}
	private copy(layer: ResidentTerrain, from: number, to: number) {
		this.indices.set(layer.source.subarray(from, to), this.used)
		this.used += to - from
	}
	private front(
		layer: ResidentTerrain,
		draw: DrawCall,
		eye: Vec3,
		from: number,
		to: number,
		run: {readonly near: boolean}
	) {
		const faces: Float32Array = draw.planes
		const [x, y, z] = eye
		const cursor = {at: from, p: ((from - draw.first) / 3) * 4}
		while (cursor.at < to) {
			const p: number = cursor.p
			const nx = f32(faces, p)
			const ny = f32(faces, Number.increment(p))
			const nz = f32(faces, p + 2)
			// It may come to face the eye before the lists are made anew.
			const soon = this.travel * (Math.abs(nx) + Math.abs(ny) + Math.abs(nz))
			if (x * nx + y * ny + z * nz + soon >= f32(faces, p + 3)) {
				const at = run.near ? this.bank - 3 : this.used
				this.indices[at] = u32(layer.source, cursor.at)
				this.indices[Number.increment(at)] = u32(layer.source, Number.increment(cursor.at))
				this.indices[at + 2] = u32(layer.source, cursor.at + 2)
				if (run.near) this.bank = at
				else this.used += 3
			}
			cursor.at += 3
			cursor.p += 4
		}
	}
	clip(layer: ResidentTerrain, draw: DrawCall, sees: BallTest, part = -1, eye = Option.none<Vec3>()) {
		if (draw.balls.byteLength === 0) return this.append(layer, draw)
		if (this.used + draw.count > this.bank) return false
		const keep = (from: number, to: number, run: {readonly near: boolean}) => {
			if (to <= from) return
			if (Option.isNone(eye)) this.copy(layer, from, to)
			else this.front(layer, draw, eye.value, from, to, run)
		}
		const at = {from: draw.first, i: 0, near: false, next: draw.first}
		const origin = Option.getOrUndefined(eye)
		const b: Float32Array = draw.balls
		const end = draw.first + draw.count
		while (at.i < b.length) {
			const p: number = at.i
			const to = smaller(end, at.next + PACKET)
			const x = f32(b, p)
			const y = f32(b, Number.increment(p))
			const z = f32(b, p + 2)
			const r = f32(b, p + 3) + 0.2
			const visible = (part < 0 || p % 16 === 4 * part) && sees(x, y, z, r)
			const near =
				this.bankOpen &&
				visible &&
				Predicate.isNotUndefined(origin) &&
				(x - origin[0]) ** 2 + (y - origin[1]) ** 2 + (z - origin[2]) ** 2 < (r + 8 + this.travel) ** 2
			if (!visible || near !== at.near) {
				keep(at.from, at.next, at)
				at.from = visible ? at.next : to
				at.near = near
			}
			at.i += 4
			at.next = to
		}
		keep(at.from, end, at)
		return true
	}
	draw(pass: Brush, start: number) {
		const n = this.used - start
		if (n > 0) {
			pass.setIndexBuffer(this.gpu, 'uint32')
			pass.drawIndexed(n, 1, start)
		}
	}
	foreground(pass: Brush, program: GPURenderPipeline) {
		const n = this.indices.length - this.bank
		if (n === 0) return
		const from = this.used
		this.indices.copyWithin(from, this.bank)
		this.used += n
		this.bank = this.indices.length
		pass.setPipeline(program)
		this.draw(pass, from)
	}
	upload(queue: GPUQueue) {
		if (this.used > this.sent) {
			queue.writeBuffer(this.gpu, this.sent * 4, this.indices, this.sent, this.used - this.sent)
		}
		this.sent = this.used
	}
}

// The same test applies to a whole run and to each packet inside it.
export function groundView(
	origin: Vec3,
	eye: readonly [number, number, number, ...number[]],
	phase: number,
	stamp: Option.Option<{readonly x: number; readonly z: number}>,
	sees: BallTest
) {
	const [ox, oy, oz] = origin
	const [x, y, z0] = eye
	return function inside(a: number, b: number, c: number, r: number) {
		if (phase === 2) {
			return Option.exists(
				stamp,
				s => Math.abs(a + ox - s.x * 4 - 2) <= r + 2 && Math.abs(c + oz - s.z * 4 - 2) <= r + 2
			)
		}
		if (phase === 1) return (a + ox - x) ** 2 + (c + oz - z0) ** 2 <= (r + 26) ** 2
		return sees(a + ox - x, b + oy - y, c + oz - z0, r)
	}
}
