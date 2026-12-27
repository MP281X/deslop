// One moment of a move, as 51 numbers in the figure's own axes, and the moves they were recorded in.
import {Array, HashMap, Number, Option, Schema, Tuple, pipe} from 'effect'

import type {Vec3} from '#rules/math.ts'
import {clamp, forRange, lerp, soft} from '#rules/math.ts'

const LONG = 51
// A recorded number is so many steps of a metre or a radian.
const FINE = 8000

export type Clip = typeof Clip.Type
// In the order `motion.bin` holds them.
export const Clip = Schema.Literals([
	'back',
	'counter',
	'crash',
	'crush',
	'cut0',
	'cut1',
	'cut2',
	'dash',
	'fall',
	'forward',
	'guard',
	'heavy',
	'hurt',
	'idle',
	'jump',
	'kneel',
	'land',
	'parry',
	'retreat',
	'right',
	'run',
	'sideDash',
	'sideDashL',
	'start',
	'stop',
	'turn',
	'walk'
])

// Where in a row each part of the figure is.
export const PART = {
	// The way of the steel from the leading fist.
	blade: 42,
	// How much of the sword lies on the shoulder.
	carry: 46,
	// Yaw, lean and roll.
	chest: 6,
	edge: 49,
	elbows: 30,
	empty: 47,
	// Of each foot where its ankle is, its yaw and pitch, how much it stands, and where its knee points.
	feet: 12,
	// Where the free hand hangs, from the neck.
	free: 39,
	hand: 36,
	head: 9,
	hips: 0,
	// How far the head is carried forward.
	lead: 48,
	pelvis: 3,
	// How much both hands hold the handle.
	two: 45,
	// How far the back bends on its own.
	waist: 50
} as const

export const FOOT = {knee: 6, long: 9, pitch: 4, stands: 5, yaw: 3} as const

export class Row {
	// How far to the side the leading fist holds the sword while it lies on the shoulder; it stays while the arm is on its way.
	hold = Option.none<number>()
	readonly values: Float32Array

	constructor(values: Float32Array) {
		this.values = values
	}

	read(part: number) {
		return this.values[part] ?? 0
	}

	vec(part: number) {
		return [this.read(part), this.read(Number.increment(part)), this.read(part + 2)] satisfies Vec3
	}

	set(part: number, value: number) {
		this.values[part] = value
	}

	// Keeps the fist where a sword on the shoulder needs it.
	stow(hold: number) {
		this.hold = Option.some(hold)
	}

	put(part: number, to: Vec3) {
		this.values.set(to, part)
	}

	move(part: number, by: number) {
		this.set(part, this.read(part) + by)
	}

	// Goes over to another row by a share of the way, all of it or only the parts from one to another.
	blend(other: Row, share: number, parts: readonly [from: number, to: number] = [0, LONG]) {
		forRange(parts[0], parts[1], index => {
			this.set(index, lerp(this.read(index), other.read(index), share))
		})
	}
}

export class Motion {
	private readonly clips: HashMap.HashMap<Clip, Int16Array>

	// The file begins with how many rows each clip has.
	constructor(bytes: ArrayBuffer) {
		const all = new Int16Array(bytes)
		const heads: number = Clip.literals.length
		const ends = Array.scan(Array.fromIterable(all.subarray(0, heads)), heads, (start, rows) => start + rows * LONG)
		this.clips = pipe(
			Clip.literals,
			Array.zip(Array.zip(ends, Array.drop(ends, 1))),
			Array.map(one => Tuple.make(one[0], all.subarray(one[1][0], one[1][1]))),
			HashMap.fromIterable
		)
	}

	// How a clip stands a share of the way through, on a smooth line through its rows.
	sample(clip: Clip, share: number) {
		const rows = pipe(
			this.clips,
			HashMap.get(clip),
			Option.getOrElse(() => new Int16Array(LONG))
		)
		const last = Number.decrement(rows.length / LONG)
		const along = clamp(share) * last
		const from = Math.floor(along)
		const start = from * LONG
		const end = (from < last ? Number.increment(from) : last) * LONG
		const before = from > 0 ? start - LONG : 0
		const after = end < last * LONG ? end + LONG : last * LONG
		const by = along - from
		const eased = soft(by)
		const bow = by * (1 - by)
		const out = 0.5 * bow * (1 - by)
		const back = 0.5 * bow * by
		const values = new Float32Array(LONG)
		forRange(0, LONG, index => {
			const here = rows[start + index] ?? 0
			const next = rows[end + index] ?? 0
			values[index] =
				(here * (1 - eased) +
					next * eased +
					out * (next - (rows[before + index] ?? 0)) -
					back * ((rows[after + index] ?? 0) - here)) /
				FINE
		})
		return new Row(values)
	}
}
