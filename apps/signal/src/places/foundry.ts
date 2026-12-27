import {Array, Number, Option, Tuple} from 'effect'

import {Ground} from '#rules/ground.ts'
import type {Mover} from '#rules/ground.ts'
import {Line} from '#rules/line.ts'
import {clamp, lerp, shown, soft} from '#rules/math.ts'
import type {Place} from '#rules/place.ts'

const LAST = -52
const PITCH = 64
export const END = 928

// A survey at metre intervals. The deck, the rails and the rules all interpolate the same two cross sections.
function section(seed: number, z: number) {
	if (z <= 8) {
		const s = -z
		return {
			w: 4 + 2 * clamp((18 - s) / 4) * clamp((s + 6) / 4) + 2 * clamp((s - 30) / 6),
			// Round the transcendental to the deck’s vertex precision on every engine.
			x: Math.fround(2.5 - 2.5 * Math.cos(clamp((s - 8) / 31) * Math.PI)),
			y: clamp((s - 11) * 0.09, 0, 2.07),
			z
		}
	}
	const i = Math.floor(Number.max(0, z - 22) / PITCH)
	const share = soft((Number.max(0, z - 22) % PITCH) / PITCH)
	function marker(index: number) {
		const dice = seed + index * 257
		const x = index === 0 ? 0 : (shown(dice) - 0.5) * 53
		const y = index === 0 ? 0 : 1 + shown(dice + 2) * 11
		return {w: index === 0 ? 4 : 4 + shown(Number.increment(dice)) * 3, x, y}
	}
	const a = marker(i)
	const b = marker(Number.increment(i))
	return {w: lerp(a.w, b.w, share), x: lerp(a.x, b.x, share), y: lerp(a.y, b.y, share), z}
}

export const smiths = Array.map([14, 24, 34], (s, i) => {
	const side = i === 1 ? -1 : 1
	const row = section(0, -s)
	return {side, x: row.x + side * (row.w - 1.6), y: row.y, z: -s}
})

export class Causeway extends Ground {
	readonly rows
	readonly seed: number
	constructor(seed: number) {
		super(
			Array.map(smiths, one => Tuple.make(one.x + one.side * 0.4, one.y + 1.84, one.z, 1.56, 1, 1.99, 0, 0, 'smith')),
			Option.none()
		)
		this.seed = seed
		this.rows = Array.makeBy(Number.increment(END - LAST), index => section(seed, index + LAST))
	}
	section(z: number) {
		const n = clamp(z, LAST, END) - LAST
		const index = Math.floor(n)
		const a = this.rows[index] ?? section(this.seed, z)
		const b = this.rows[Number.increment(index)] ?? a
		return {w: lerp(a.w, b.w, n - index), x: lerp(a.x, b.x, n - index), y: lerp(a.y, b.y, n - index), z}
	}
	override isInside(x: number, z: number) {
		const row = this.section(z)
		return Math.abs(x - row.x) <= row.w && z >= LAST && z <= END
	}
	override under(x: number, y: number, z: number, pad = 0) {
		const row = this.section(z)
		const on = Math.abs(x - row.x) <= row.w + pad && z >= LAST && z <= END && row.y <= y
		return {ceiling: Infinity, kind: on ? Option.some('bridge') : Option.none<string>(), level: on ? row.y : -Infinity}
	}
	override free(mover: Mover, bystanders = this.bystanders) {
		const free = super.free(mover, bystanders)
		const z = clamp(free.z, LAST + 1.95 + mover.radius, END - mover.radius)
		const row = this.section(z)
		const room = row.w - mover.radius - 0.18
		return {...free, x: clamp(free.x, row.x - room, row.x + room), z}
	}
}

export function foundry(seed: number) {
	const ground = new Causeway(seed)
	const path = Array.reverse(ground.rows)
	const line = new Line(Array.map(path, row => Tuple.make(row.x, row.y, row.z)))
	const start = ground.section(END - 9)
	return {
		ground,
		isRoad: true,
		lens: {
			angle: 0,
			gate: line.long + 20,
			mouth: [5, 2, -52],
			narrow: Option.none(),
			pull: 0,
			seeksFrom: line.long - 20,
			seeksTo: line.long - 13
		},
		line,
		site: {
			at: [6.42, 2.07, -41.07],
			from: line.long - 20,
			gap: 6.4,
			isLevel: (y: number) => y > 1.8,
			to: Number.increment(line.long),
			yaw: 0
		},
		start: [start.x, start.y, start.z, line.angle(9), -0.14]
	} satisfies Place
}
