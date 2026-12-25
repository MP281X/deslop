// A giant that asks for something of its own: its heart moves, parts of it come off, and a friend changes what it does. Whoever gets past its heart is flicked to where it was.
import {Array, Number} from 'effect'

import {Giant} from './giant.ts'
import type {Around, Body, Met} from './giant.ts'

import type {Rider} from '#game/rider.ts'
import type {Ground, Stand} from '#land/ground.ts'
import {clamp, scaled, smooth} from '#rig/space.ts'
import type {Frame, Vector} from '#rig/space.ts'

// It is drawn on the way to its next pose, so that is worked out so many seconds ahead.
const LEAD = 1 / 12

// What a body shows: its own time in seconds, how it looks at you, and how large its heart is.
export type Mood = {
	readonly beat: number
	// It laughs at whoever missed: how far it shakes, -1 to 1.
	readonly laugh: number
	// 0 far away, 1 when you are there.
	readonly near: number
	readonly nod: number
	readonly time: number
	readonly yaw: number
}

// Seconds in which nobody bounces off again: long enough to come back and get past, also under a thumb that never lifts.
export const SPARED = 3

// At the heart only speed counts.
export function goes(rider: Rider) {
	if (rider.sure) return 'breaks'
	return rider.hurt > SPARED ? 'bounces' : 'misses'
}

// `isHigh` is for one whose heart may hang too high for one rider: the others have it where anybody gets to it.
export type Kind = {readonly body: Body; readonly isHigh: boolean; readonly land: Ground}

export abstract class Beast extends Giant {
	override readonly isTrial = true
	override readonly isWide: boolean = true
	protected readonly land: Ground
	protected now = 0
	// When somebody last missed it, and how many metres behind the heart one has.
	protected missed = -9
	protected past = 3
	private shown = -1

	constructor(n: number, stand: Stand, options: Kind) {
		super(n, {...stand, isTall: stand.isTall && options.isHigh}, options.body)
		this.land = options.land
		// It stands on the ground, however large it is.
		this.foot = stand.y
	}

	// One step of a rider near it, up to the heart.
	protected abstract touch(rider: Rider, dt: number): Met

	// Where its heart is at this second of the game.
	protected abstract sway(now: number): void

	protected abstract stand(mood: Mood, rider: Rider): readonly Frame[]

	override meet(rider: Rider, dt: number) {
		const met = this.touch(rider, dt)
		if (met !== 'misses' || rider.hurt < 1) return met
		const ahead = this.ahead(rider) + this.past
		return ahead <= 0 && ahead + rider.vs * dt > 0 ? 'passes' : met
	}

	// Within so many metres of the heart, and more of a large one.
	protected isAt(rider: Rider, reach: number, flat = 1) {
		const more = Number.max(0, Number.decrement(this.size)) * 3.5
		return Math.hypot(this.ahead(rider), this.above(rider) * flat, this.across(rider) * flat) < reach + more
	}

	// Pressed above it you come down on the heart, not beside it, from as high as this.
	protected guide(rider: Rider, dt: number, most: number) {
		const high = Number.increment(-this.above(rider))
		if (!Number.between(high, {maximum: most, minimum: 0})) return
		const down = Number.max(8, -rider.vy)
		const left = clamp((Math.sqrt(down * down + 256 * high) - down) / 128, 0.07, 1)
		rider.nudge(
			clamp((this.ahead(rider) / left - rider.vs) * 6, -260, 90) * dt,
			clamp((this.across(rider) / left - rider.vx) * 5, -90, 90) * dt,
			0
		)
	}

	override move(_dt: number, around: Around) {
		this.now = around.now
		this.sway(around.now)
	}

	override answer(rider: Rider, met: Met) {
		if (met === 'breaks') {
			rider.through(this.grown)
		} else if (met === 'bounces') {
			this.hit = this.now
			rider.bounce()
		} else if (met === 'passes') {
			// Up when the heart hung above you, down when you flew over it, and to its side. It costs no time.
			this.missed = this.now
			rider.flick(clamp(this.across(rider) * 1.5, -14, 14), this.above(rider) > 0 ? 25 : -30)
		} else {
			rider.batter()
		}
	}

	// ---- its body, in its own space: feet at 0, as large as the clay, looking along z at whoever comes
	protected override pose(tick: number, near: number, rider: Rider, now: number) {
		const after = 1 - smooth(0.9, 1.6, now - this.missed)
		const far = smooth(120, 340, this.s - rider.s)
		this.sway(now + LEAD)
		const frames = this.stand(
			{
				// It beats faster while your cape burns. Far away it is larger than it is, so one sees what to go for.
				beat: (1 + far * 0.9) * (1 + 0.08 * Number.max(0, Math.sin(tick * (rider.sure ? 0.75 : 0.47)))),
				laugh: after * Math.sin(tick * 2.6),
				near,
				nod: clamp((rider.y - 24) * 0.008, -0.25, 0.3),
				time: now + LEAD,
				// It looks after you when you got past.
				yaw: clamp((rider.x - this.x) * (0.02 + after * 0.06), -0.5 - after, 0.5 + after)
			},
			rider
		)
		this.sway(now)
		return frames
	}

	override show(tick: number, rider: Rider, now: number) {
		this.share = now * 12 - tick
		if (this.shown === tick) return
		const isNew = this.shown < 0
		this.shown = tick
		this.before = this.frames
		super.show(tick, rider, now)
		if (isNew) this.before = this.frames
	}

	// What came off is not drawn any more, from this moment on.
	override lose(part: number) {
		super.lose(part)
		this.frames = this.without(this.frames, part)
		this.before = this.without(this.before, part)
	}

	private without(frames: readonly Frame[], part: number) {
		return Array.map(frames, (frame, bone) => (this.partOf(bone) === part ? scaled(frame, 0) : frame))
	}

	override retime(seconds: number) {
		super.retime(seconds)
		this.now += seconds
		this.missed += seconds
	}

	protected clay() {
		return this.body.size * this.size
	}

	protected inside(s: number, x: number, y: number) {
		const clay = this.clay()
		return [(x - this.x) / clay, (y - this.y - this.rise()) / clay, (this.s - s) / clay] satisfies Vector
	}

	protected heartInside() {
		return this.inside(this.s - this.front, this.x + this.aside, this.y + this.heart)
	}

	// The grass under a foot.
	protected grass(x: number, z: number) {
		const clay = this.clay()
		return (this.land.height(this.x + x * clay, this.s - z * clay) - this.y - this.rise()) / clay
	}
}
