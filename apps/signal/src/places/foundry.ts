import {Array, Number, Option, Tuple, pipe} from 'effect'

import {basin} from './basin.ts'
import {OUTLET, ValleyGround} from './ground.ts'

import type {Mover} from '#rules/ground.ts'
import {Line} from '#rules/line.ts'
import {clamp, lerp} from '#rules/math.ts'
import type {Place} from '#rules/place.ts'

const LAST = -52
export const END = 27
function section(z: number) {
	const s = -z
	return {
		w: 4 + 2 * clamp((18 - s) / 4) * clamp((s + 6) / 4) + 2 * clamp((s - 30) / 6),
		x: Math.fround(2.5 - 2.5 * Math.cos(clamp((s - 8) / 31) * Math.PI)),
		y: clamp((s - 11) * 0.09, 0, 2.07),
		z
	}
}
export const smiths = Array.map([14, 24, 34], (s, i) => {
	const side = i === 1 ? -1 : 1
	const row = section(-s)
	return {side, x: row.x + side * (row.w - 1.6), y: row.y, z: -s}
})

export class Causeway extends ValleyGround {
	constructor(seed: number) {
		const survey = basin(seed)
		super(
			survey,
			Array.map(smiths, one => Tuple.make(one.x + one.side * 0.4, one.y + 1.84, one.z, 1.56, 1, 1.99, 0, 0, 'smith'))
		)
	}
	private readonly rows = Array.map(Array.range(LAST, END), section)
	section(z: number) {
		const n = Math.floor(z)
		const a = this.rows[n - LAST] ?? section(n)
		const b = this.rows[Number.increment(n - LAST)] ?? section(Number.increment(n))
		return {w: lerp(a.w, b.w, z - n), x: lerp(a.x, b.x, z - n), y: lerp(a.y, b.y, z - n), z}
	}
	protected override paving(x: number, y: number, z: number, pad: number) {
		if (z > END || Math.abs(x) > 8) return super.paving(x, y, z, pad)
		const row = this.section(z)
		return Math.abs(x - row.x) <= row.w + pad && z >= LAST && row.y <= y ? row.y : -Infinity
	}
	override free(mover: Mover, bystanders = this.bystanders) {
		const free = super.free(mover, bystanders)
		if (free.z > END || Math.abs(free.x) > 7) return free
		const z = Number.max(free.z, LAST + 1.95 + mover.radius)
		const row = this.section(z)
		const room = row.w - mover.radius - 0.18
		return {...free, x: clamp(free.x, row.x - room, row.x + room), z}
	}
}
function build(seed: number) {
	const ground = new Causeway(seed)
	const route = Array.map(ground.survey.route, p =>
		Tuple.make(p.x - ground.survey.gate.x, p.y - ground.survey.gate.y, p.z - ground.survey.gate.z + OUTLET)
	)
	const tail = Array.map(Array.range(0, OUTLET - LAST), i => {
		const row = section(OUTLET - i)
		return Tuple.make(row.x, row.y, row.z)
	})
	const line = new Line([...route, ...tail])
	const start = line.place(7)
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
		start: [...start, line.angle(7), -0.14]
	} satisfies Place
}

// Waiting, predictive play and a reconnect often ask for one seed in quick succession.
const recent = {place: Option.none<ReturnType<typeof build>>()}
export function foundry(seed: number) {
	return pipe(
		recent.place,
		Option.filter(p => p.ground.survey.seed === seed),
		Option.getOrElse(() => {
			const place = build(seed)
			recent.place = Option.some(place)
			return place
		})
	)
}
