// One stroke of a blade: a drawn shape bent along the way the blade really went.
import {Number, Schema} from 'effect'

import {CLIPS} from './cards.ts'
import type {Clip} from './cards.ts'
import {stuffAt} from './colours.ts'
import type {Stuff} from './colours.ts'
import type {Shine} from './daylight.ts'
import {COLUMNS} from './strip.ts'
import type {Cut, Strip} from './strip.ts'

import {forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// How many steps of the blade are remembered.
const STEPS = 72
// Drawings a second in which a finished stroke breaks up, and how many of them it has.
const BREAKS = {drawings: 3, rate: 14}
const LOOKS: Readonly<Record<Manner, Look>> = {
	dash: {behind: 0.9, clip: 'dash', reach: 1, stuff: 'air'},
	dry: {behind: 0.3, clip: 'dry', reach: 0.4, stuff: 'air'},
	hook: {behind: -0.45, clip: 'heavy', reach: 0.8, stuff: 'fire'},
	light: {behind: 0.36, clip: 'light', reach: 0.4, stuff: 'fire'},
	loaded: {behind: 0.34, clip: 'loaded', reach: 0.36, stuff: 'loaded'},
	red: {behind: -0.45, clip: 'heavy', reach: 0.9, stuff: 'red'}
}

// Where a blade leaves the hand, and its tip.
export type Blade = {readonly from: Vec3; readonly to: Vec3}

export type Manner = typeof Manner.Type
export const Manner = Schema.Literals(['dash', 'dry', 'hook', 'light', 'loaded', 'red'])

type Look = {
	// Metres it lies behind its real place: a knight's head and arms stay in front of his own cut, the enemy's cut lies in front of the enemy.
	readonly behind: number
	readonly clip: Clip
	// How much of the blade it covers.
	readonly reach: number
	readonly stuff: Stuff
}

export type State = typeof State.Type
const State = Schema.Literals(['free', 'growing', 'leaving'])

export type Birth = {readonly floor: number; readonly manner: Manner; readonly owner: number; readonly shine: Shine}

export class Ribbon {
	owner = 0
	// Free, following a blade, or breaking up.
	state: State = 'free'
	// Over, though its blade still cuts: it does not begin again.
	isSpent = false
	left = 0

	private readonly arcs = new Float32Array(COLUMNS)
	private count = 0
	private drawn = -1
	private floor = 0
	private hold = 0.05
	private look = LOOKS.dry
	private movedAt = 0
	private readonly path = new Float32Array(STEPS * 6)
	private readonly point = new Float32Array(6)
	private shine: Shine = {colour: [0, 0, 0], shade: [0, 0, 0], way: [0, 1, 0]}
	// Which side of the shape the eye has seen so far.
	private turned = 0

	begin(birth: Birth) {
		this.owner = birth.owner
		this.state = 'growing'
		this.isSpent = false
		this.count = 0
		this.hold = 0.05
		this.look = LOOKS[birth.manner]
		this.floor = birth.floor
		this.shine = birth.shine
	}

	end(now: number) {
		this.state = 'leaving'
		this.left = now
	}

	free() {
		this.state = 'free'
	}

	// Its blade no longer cuts.
	letGo(now: number) {
		if (this.state === 'growing') this.end(now)
		this.isSpent = false
	}

	// The thin cold stroke becomes the hot one when it lands, and stays whole for `hold` seconds after its blade has stopped.
	turn(manner: Manner, hold: number) {
		this.look = LOOKS[manner]
		this.hold = hold
		this.drawn = -1
	}

	private read(at: number) {
		return this.path[at] ?? 0
	}

	private far(from: number, to: Vec3) {
		return Math.hypot(this.read(from) - to[0], this.read(Number.increment(from)) - to[1], this.read(from + 2) - to[2])
	}

	// Below 0 when the blade has turned round since the step before.
	private wayOn(last: number, to: Vec3) {
		return (
			(to[0] - this.read(last)) * (this.read(last) - this.read(last - 6)) +
			(to[1] - this.read(Number.increment(last))) * (this.read(Number.increment(last)) - this.read(last - 5)) +
			(to[2] - this.read(last + 2)) * (this.read(last + 2) - this.read(last - 4))
		)
	}

	follow(blade: Blade, now: number) {
		const last = Number.decrement(this.count) * 6 + 3
		if (this.count > 0 && this.far(last, blade.to) < 0.015) return
		// The blade comes back: this stroke is over.
		if (this.count > 3 && this.wayOn(last, blade.to) < 0) {
			this.end(now)
			this.isSpent = true
			return
		}
		if (this.count === STEPS) {
			this.path.copyWithin(0, 6)
			this.count = Number.decrement(STEPS)
		}
		this.path.set([...blade.from, ...blade.to], this.count * 6)
		this.count += 1
		this.drawn = -1
		this.movedAt = now
	}

	// Stopped by what it hit, a stroke breaks up at once.
	rest(now: number) {
		if (this.state === 'growing' && this.count > 2 && now - this.movedAt > this.hold) {
			this.end(now)
			this.isSpent = true
		}
	}

	isGone(now: number) {
		return this.state === 'leaving' && now - this.left > BREAKS.drawings / BREAKS.rate
	}

	// The blade at `u` steps from the first one, on a smooth line through all of them, into `point`.
	private goTo(u: number) {
		const i = Number.min(this.count - 2, Math.floor(u))
		const t = u - i
		const before = Number.max(0, Number.decrement(i)) * 6
		const here = i * 6
		const next = Number.increment(i) * 6
		const after = Number.min(Number.decrement(this.count), i + 2) * 6
		forRange(0, 6, k => {
			const a = this.read(before + k)
			const b = this.read(here + k)
			const c = this.read(next + k)
			const d = this.read(after + k)
			this.point[k] = b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))
		})
	}

	private value(k: number) {
		return this.point[k] ?? 0
	}

	// How far along the stroke each cut lies.
	private measure() {
		this.arcs[0] = 0
		this.goTo(0)
		forRange(1, COLUMNS, column => {
			const x = this.value(3)
			const y = this.value(4)
			const z = this.value(5)
			this.goTo((column / Number.decrement(COLUMNS)) * Number.decrement(this.count))
			this.arcs[column] =
				(this.arcs[Number.decrement(column)] ?? 0) + Math.hypot(this.value(3) - x, this.value(4) - y, this.value(5) - z)
		})
	}

	// A stroke that has only begun is slim, and a long blade's is not as much wider as it is longer.
	private reach() {
		const last = Number.decrement(this.count) * 6
		const size = Math.hypot(
			this.read(last + 3) - this.read(last),
			this.read(last + 4) - this.read(Number.increment(last)),
			this.read(last + 5) - this.read(last + 2)
		)
		const full = this.look.reach * Number.min(1, Math.sqrt(0.75 / size))
		return full * Number.min(1, (0.62 * (this.arcs[Number.decrement(COLUMNS)] ?? 0)) / (full * size))
	}

	// Draws the shape as `eye` sees it. Tells whether anything changed since the last time.
	write(strip: Strip, slot: number, now: number, eye: Vec3) {
		const gone = Number.min(Number.decrement(BREAKS.drawings), Math.floor((now - this.left) * BREAKS.rate))
		const drawing = this.state === 'growing' ? 0 : gone
		if (this.count < 3 || this.drawn === drawing) return false
		this.drawn = drawing
		this.measure()
		this.turned = 0
		const reach = this.reach()
		const look = {
			clip: CLIPS[this.look.clip][0] + drawing,
			share: drawing / BREAKS.drawings,
			shine: this.shine,
			stuff: stuffAt(this.look.stuff)
		}
		forRange(0, COLUMNS, column => {
			const cut = this.cutAt(column, eye, reach)
			strip.write(slot, column, cut, look)
		})
		return true
	}

	// One cut across the shape: its two ends, how far along the stroke it is and how far behind its place it lies.
	private cutAt(column: number, eye: Vec3, reach: number) {
		const u = (column / Number.decrement(COLUMNS)) * Number.decrement(this.count)
		this.goTo(Number.max(0, u - 0.3))
		const x = this.value(3)
		const y = this.value(4)
		const z = this.value(5)
		this.goTo(Number.min(Number.decrement(this.count), u + 0.3))
		const way = [this.value(3) - x, this.value(4) - y, this.value(5) - z] as const
		this.goTo(u)
		const along = (this.arcs[column] ?? 0) / Number.max(this.arcs[Number.decrement(COLUMNS)] ?? 0, 1e-9)
		const wide = [
			(this.value(3) - this.value(0)) * reach,
			(this.value(4) - this.value(1)) * reach,
			(this.value(5) - this.value(2)) * reach
		] as const
		const at = [this.value(3) + wide[0] * 0.04, this.value(4) + wide[1] * 0.04, this.value(5) + wide[2] * 0.04] as const
		const seen = [at[0] - eye[0], at[1] - eye[1], at[2] - eye[2]] as const
		const across = [
			way[1] * seen[2] - way[2] * seen[1],
			way[2] * seen[0] - way[0] * seen[2],
			way[0] * seen[1] - way[1] * seen[0]
		] as const
		const size = Number.max(Math.hypot(across[0], across[1], across[2]), 1e-12)
		const facing = (wide[0] * across[0] + wide[1] * across[1] + wide[2] * across[2]) / size
		this.turned += facing
		// Seen on edge it is widened towards the eye, so it stays a shape.
		const least = Math.hypot(wide[0], wide[1], wide[2]) * 0.42
		const wanted = this.turned < 0 ? -least : least
		const added = Math.abs(facing) < least ? (wanted - facing) / size : 0
		const taper = Number.min(1, 0.04 + along * 2.2)
		const width = [
			(wide[0] + across[0] * added) * taper,
			(wide[1] + across[1] * added) * taper,
			(wide[2] + across[2] * added) * taper
		] as const
		const lower = [at[0] - width[0] * 1.12, at[1] - width[1] * 1.12, at[2] - width[2] * 1.12] as const
		const upper = [at[0] + width[0] * 0.12, at[1] + width[1] * 0.12, at[2] + width[2] * 0.12] as const
		// Never so far that it would sink into the floor.
		const room = Number.max(
			0,
			(0.9 * (Number.min(lower[1], upper[1]) - this.floor) * Math.hypot(seen[0], seen[1], seen[2])) /
				Number.max(0.2, -seen[1])
		)
		return {
			along,
			behind: this.look.behind > 0 ? Number.min(this.look.behind * (1 - 0.5 * along), room) : this.look.behind,
			lower,
			upper
		} satisfies Cut
	}
}
