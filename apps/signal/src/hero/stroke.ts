// A blow with the sword: which of the recorded ones, and where it stands so that its edge arrives when the rules say.
import {Number, Option, Schema} from 'effect'

import {AHEAD, add, sub, unit} from './frames.ts'
import {PART} from './row.ts'
import type {Clip, Motion} from './row.ts'

import type {Body} from '#rules/body.ts'
import {clamp, lerp, soft} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const CUTS = ['cut0', 'cut1', 'cut2'] as const
// Seconds of the recorded cuts, and where in them the edge arrives.
const CUT = {lasts: 0.59, meets: 0.196}
const HEAVY = {lasts: 0.4284, meets: 0.609}
const COUNTER_MEETS = 0.37
// Where the recorded edge passes in front of the chest.
const MARK: Vec3 = [0, 1.12, 0.679]

export type Style = typeof Style.Type
const Style = Schema.Literals(['counter', 'cut0', 'cut1', 'cut2', 'heavy', 'held'])

function heavyOf(body: Body, charged: Option.Option<number>) {
	if (!body.isFighting) return body.act.isHeld ? 'held' : 'heavy'
	if (Option.exists(charged, seconds => seconds > 0.19)) return 'held'
	return body.act.isFast || body.act.isHeld ? 'counter' : 'heavy'
}

export class Stroke {
	// Seconds until the edge arrives.
	arrives = 0
	// How much the edge has to go through what it meets.
	contact = 0
	style: Style = 'cut0'

	private count = -1
	private readonly motion: Motion
	// Seconds since the last blow, after which a row of cuts begins anew.
	private quiet = 9
	private swing = -1

	constructor(motion: Motion) {
		this.motion = motion
	}

	reset() {
		this.count = -1
		this.quiet = 9
	}

	rest(dt: number) {
		this.quiet += dt
	}

	isAnother(swing: number) {
		return swing !== this.swing
	}

	// `charged` is how long the blade was drawn back on guard.
	begin(body: Body, charged: Option.Option<number>) {
		const isHeavy = body.act.kind === 'heavy'
		this.count = this.quiet < 0.42 ? Number.increment(this.count) % 3 : 0
		if (isHeavy) this.count = 2
		this.swing = body.act.swing
		this.style = isHeavy ? heavyOf(body, charged) : (CUTS[this.count] ?? 'cut0')
		const windup = this.style === 'heavy' ? 0.3666 : 0.1866
		const light = body.isFighting ? CUT.meets : 0.15
		this.arrives = isHeavy ? windup : light
	}

	get isLight() {
		return this.style === 'cut0' || this.style === 'cut1' || this.style === 'cut2'
	}

	// When the steel meets the floor, for the blows that go down to it.
	get slams() {
		return Option.liftPredicate(
			this.arrives + (this.isLight ? 0.051 : 0.105),
			() => this.style === 'cut2' || this.style === 'heavy' || this.style === 'held'
		)
	}

	// The share of a cut, `clock` seconds from the moment its edge arrives.
	private cutShare(clock: number, extra: number, body: Body) {
		if (clock <= 0) return ((1 + clock / this.arrives) * CUT.meets) / CUT.lasts
		const late = body.isFighting
			? clock - Number.min(extra, (Number.max(0, clock - 0.054) * extra) / (extra + 0.34))
			: (clock * 0.394) / 0.25
		return (CUT.meets + late) / CUT.lasts
	}

	private heavyShare(clock: number, extra: number) {
		const middle = this.style === 'counter' ? COUNTER_MEETS : HEAVY.meets
		const start = this.style === 'held' ? 0.37 : 0
		if (clock <= 0) return lerp(start, middle, clamp(1 + clock / this.arrives))
		const late = clock - Number.min(extra, (Number.max(0, clock - 0.0684) * extra) / (extra + 0.36))
		return middle + ((1 - middle) * late) / HEAVY.lasts
	}

	step(body: Body, since: number) {
		this.quiet = 0
		const isFrozen = body.isFighting && body.stop > 0 && body.act.since >= this.arrives
		const raw = since - this.arrives
		const clock = isFrozen ? 0 : raw * (1 - 0.995 * Math.exp((-raw * raw) / 0.00032))
		const whiff = body.act.kind === 'heavy' ? 0.2 : 0.18
		const extra = body.act.phase === 'whiff' ? whiff : 0
		const heavy: Clip = this.style === 'counter' ? 'counter' : 'heavy'
		const clip: Clip = this.style === 'cut0' || this.style === 'cut1' || this.style === 'cut2' ? this.style : heavy
		const row = this.motion.sample(
			clip,
			this.isLight ? this.cutShare(clock, extra, body) : this.heavyShare(clock, extra)
		)
		this.contact = 1 - soft(Math.abs(clock), 0.004, 0.081)
		// The edge goes exactly through the mark at the moment it arrives, straight ahead.
		const middle = this.style === 'counter' ? COUNTER_MEETS : HEAVY.meets
		const mark = this.motion.sample(clip, this.isLight ? CUT.meets / CUT.lasts : middle)
		row.put(PART.hand, add(row.vec(PART.hand), sub(MARK, mark.vec(PART.hand)), this.contact))
		row.put(PART.blade, unit(add(row.vec(PART.blade), sub(AHEAD, mark.vec(PART.blade)), this.contact)))
		return row
	}
}
