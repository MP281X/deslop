// What the figure does with what the rules say about its body: which move, how far through it, and how one goes over to the next.
import {Function, Match, Number, Option} from 'effect'

import {NOWHERE, add, long, sub, unit} from './frames.ts'
import type {Footfall, Mode} from './pose.ts'
import {PART} from './row.ts'
import type {Clip, Motion, Row} from './row.ts'
import {Stride} from './stride.ts'
import type {Going} from './stride.ts'
import {Stroke} from './stroke.ts'

import type {Body} from '#rules/body.ts'
import {between, clamp, lerp, soft, wrap} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// Metres nobody moves in one step: they jumped.
const FAR = 2.65
// How long a sword held low is still a parry after it turned a blade.
const SNAPS = 0.215
// Seconds one move takes to go over to the next.
const FADES: Readonly<Record<Mode, number>> = {
	air: 0.148,
	charge: 0.135,
	dodge: 0.071,
	heavy: 0.114,
	hurt: 0.054,
	ko: 0.14,
	land: 0.096,
	light: 0.098,
	parry: 0.057,
	ready: 0.247,
	rest: 0.225,
	rise: 0.11,
	run: 0.225,
	stop: 0.166,
	walk: 0.225
}
// Where the fists pass between the shoulder and the guard, and the way the steel swings out.
const PASSES: Vec3 = [-0.119, 1.403, 0.398]
const SWINGS: Vec3 = [-1, 0.61, 0.09]

export type Seen = {
	// The middle of the enemy's blade.
	readonly blade: Vec3
	readonly body: Body
	// Its place is all a knight needs of the enemy.
	readonly foe: {readonly at: Vec3}
}

// The air a blow, a dash or a drawn-back blade pushes at the cloak: from where, and how hard.
export type Gust = {readonly from: Vec3; readonly power: number}

function isBlow(mode: Mode) {
	return mode === 'heavy' || mode === 'light'
}

export class Mover {
	contact = 0
	gusts: readonly Gust[] = []
	isFirst = true
	mode: Mode = 'rest'
	news: readonly Footfall[] = []
	since = 0
	target = Option.none<Vec3>()
	time = 0
	yaw = 0

	// Seconds of its own time this step takes: hardly any while both bodies stand still under a blow.
	private active = 0
	// The first step after a jump through space has no move before it.
	private isNew = true
	private before = Option.none<Row>()
	private charge = 0
	private dash: Clip = 'dash'
	private fade = 0
	private fallSpeed = 0
	private impact = 0
	private lands = 0
	private last = Option.none<Vec3>()
	private lastSince = 0
	private lastTold = 0
	private readonly motion: Motion
	private parries = 0
	private row = Option.none<Row>()
	// Seconds since the last blade it turned.
	private snapped = 9
	private readonly stride: Stride
	private readonly stroke: Stroke

	constructor(motion: Motion) {
		this.motion = motion
		this.stride = new Stride(motion)
		this.stroke = new Stroke(motion)
	}

	private reset(yaw: number) {
		this.isNew = true
		this.isFirst = true
		this.mode = 'rest'
		this.yaw = yaw
		this.row = Option.none()
		this.time = 0
		this.since = 0
		this.charge = 0
		this.fallSpeed = 0
		this.impact = 0
		this.lastTold = 0
		this.snapped = 9
		this.stride.reset()
		this.stroke.reset()
	}

	private tell(kind: Footfall['kind'], at: Vec3, power = 1) {
		this.news = [...this.news, {at, kind, power}]
	}

	private gust(way: Vec3, power: number) {
		this.gusts = [
			...this.gusts,
			{
				from: add(
					Option.getOrElse(this.last, () => NOWHERE),
					way
				),
				power
			}
		]
	}

	private get ahead() {
		return [Math.sin(this.yaw), 0, Math.cos(this.yaw)] satisfies Vec3
	}

	private fightMode(body: Body) {
		if (
			body.act.kind === 'light' ||
			body.act.kind === 'heavy' ||
			body.act.kind === 'dodge' ||
			body.act.kind === 'hurt' ||
			body.act.kind === 'ko' ||
			body.act.kind === 'rise'
		) {
			return body.act.kind
		}
		if (body.act.kind === 'deflect') return 'parry'
		if (body.act.isHolding) return 'charge'
		return this.snapped < SNAPS ? 'parry' : 'ready'
	}

	private groundMode(speed: number) {
		if (this.mode === 'air' || (this.mode === 'land' && this.since < this.lands)) return 'land'
		if (speed > (this.mode === 'run' ? 2.63 : 3.26)) return 'run'
		if (this.mode === 'run') return 'stop'
		if (speed > 0.34) return this.mode === 'stop' && this.since < 0.76 ? 'stop' : 'walk'
		return this.mode === 'walk' || (this.mode === 'stop' && this.since < 0.76) ? 'stop' : 'rest'
	}

	private nextMode(body: Body, speed: number) {
		if (body.act.kind === 'jump') return 'air'
		if (body.isFighting) return this.fightMode(body)
		// A blow taken as the fight ends is still felt to its end.
		if (!this.isNew && this.mode === 'hurt' && this.since < 0.34) return 'hurt'
		if (body.act.kind === 'cut') return 'light'
		if (body.act.kind === 'heavy' || body.act.kind === 'charge') return body.act.kind
		// A hard stop shows before anything else but a blow.
		if (!this.isNew && this.mode === 'stop' && this.since < 0.18 && speed < 2.65) return 'stop'
		if (body.act.kind === 'ko' || body.act.kind === 'rise' || body.act.kind === 'dodge') return body.act.kind
		return Option.isNone(body.deck) ? 'air' : this.groundMode(speed)
	}

	private begin(mode: Mode, body: Body) {
		// After a jump through space nothing came before.
		const was = this.isNew ? 'rest' : this.mode
		this.since = 0
		this.before = this.row
		this.fade = mode === 'ready' && was === 'charge' ? 0.18 : FADES[mode]
		if (isBlow(mode)) this.beginStroke(body, was)
		if (mode === 'dodge') this.beginDash(body)
		if (mode === 'air') this.fallSpeed = 0
		if (mode === 'charge') this.charge = 0
		if (mode === 'stop') this.stride.begin(was === 'walk' ? 0 : 1)
		if (mode === 'run') {
			this.tell('start', [body.x, body.y, body.z])
			this.stride.begin(was === 'land' ? 0.4 : 0)
		}
		if (mode === 'land') this.beginLanding(body)
		this.mode = mode
		this.isNew = false
	}

	private beginStroke(body: Body, was: Mode) {
		this.stroke.begin(body, was === 'charge' ? Option.some(this.charge) : Option.none())
		if (this.stroke.style === 'held') this.fade = 0.057
	}

	private beginLanding(body: Body) {
		this.impact = soft(this.fallSpeed, 7.85, 10.75)
		this.lands = lerp(0.176, 0.397, this.impact)
		this.tell('land', [body.x, body.y, body.z], 1 + this.impact)
	}

	private beginDash(body: Body) {
		const aside = body.act.x * Math.cos(this.yaw) - body.act.z * Math.sin(this.yaw)
		const ahead = body.act.x * Math.sin(this.yaw) + body.act.z * Math.cos(this.yaw)
		const sideways = aside > 0 ? 'sideDashL' : 'sideDash'
		const straight = ahead < 0 ? 'retreat' : 'dash'
		this.dash = Math.abs(aside) > Math.abs(ahead) ? sideways : straight
		this.gust([body.act.x, 0, body.act.z], 1.2)
	}

	private play(seen: Seen, going: Going) {
		return Match.value(this.mode).pipe(
			Match.when('run', () => this.stride.run(going)),
			Match.when('walk', () => this.stride.walk(going)),
			Match.when('stop', () => this.stride.stop(this.since, this.time)),
			Match.when('air', () => this.fly(seen.body)),
			Match.when('land', () => this.land()),
			Match.whenOr('light', 'heavy', () => this.strike(seen.body, going)),
			Match.when('ready', () => {
				const row = this.stride.guard(this.time)
				this.stride.circle(row, going)
				return row
			}),
			Match.when('charge', () => this.draw(going)),
			Match.when('dodge', () => this.dodge(seen.body)),
			Match.when('parry', () => this.parry(seen)),
			Match.when('hurt', () => {
				const isCrushed = seen.body.act.phase === 'crush'
				return this.motion.sample(isCrushed ? 'crush' : 'hurt', this.since / (isCrushed ? 0.48 : 0.34))
			}),
			Match.when('ko', () => this.fall()),
			Match.when('rise', () => this.rise(seen.body)),
			Match.when('rest', () => this.stride.rest(this.time)),
			Match.exhaustive
		)
	}

	private fly(body: Body) {
		this.fallSpeed = Number.max(this.fallSpeed, -body.dy)
		const row = this.motion.sample('jump', clamp(0.52 - body.dy * 0.074))
		row.blend(this.motion.sample('fall', clamp((this.fallSpeed - 4) / 8)), soft(this.fallSpeed, 4.48, 8.48))
		return row
	}

	private land() {
		const share = this.since / this.lands
		const row = this.motion.sample('land', share)
		row.blend(this.motion.sample('crash', share), this.impact)
		if (this.since > this.lands * 0.58) {
			row.blend(this.stride.rest(this.time), soft(share, 0.58, 1) * 0.52, [PART.hips, PART.feet])
		}
		return row
	}

	private strike(body: Body, going: Going) {
		const row = this.stroke.step(body, this.since)
		if (!this.stroke.isLight && this.hasPassed(this.stroke.arrives - 0.103)) this.gust(this.ahead, 1.54)
		if (!body.isFighting) this.stride.under(row, going)
		this.contact = this.stroke.contact
		return row
	}

	private hasPassed(moment: number) {
		return this.lastSince < moment && this.since >= moment
	}

	// The blade drawn back, trembling the longer it is held.
	private draw(going: Going) {
		const row = this.stride.guard(this.time)
		const drive = this.stride.circle(row, going)
		this.charge += this.active
		const share = soft(this.charge, 0, 0.27)
		const back = this.motion.sample('heavy', 0.37 * clamp(this.charge / 0.27))
		row.blend(back, share, [PART.hips, PART.feet])
		row.blend(back, share * (1 - drive), [PART.feet, PART.elbows])
		row.blend(back, share, [PART.elbows, row.values.length])
		row.move(Number.increment(PART.hips), -0.044 * soft(this.charge, 0.27, 1.17))
		row.move(Number.increment(PART.hand), 0.004 * Math.sin(49 * this.time) * share)
		return row
	}

	private dodge(body: Body) {
		const row = this.motion.sample(this.dash, this.since / 0.34)
		if (this.dash === 'sideDash' || this.dash === 'sideDashL') {
			const trailing = this.dash === 'sideDash' ? PART.feet + 11 : PART.feet + 2
			row.set(trailing, Number.max(-0.202, row.read(trailing)))
		}
		if (body.act.isBlocked) row.blend(this.stride.guard(this.time), 0.77)
		if (this.since > 0.244) row.blend(this.stride.guard(this.time), soft(this.since, 0.244, 0.391))
		return row
	}

	private parry(seen: Seen) {
		const holds = seen.body.act.window === 0 ? 0.2 : seen.body.act.window
		const rests = seen.body.act.recover === 0 ? 0.24 : seen.body.act.recover
		const share = Number.min(0.47, this.since * 3.47) + 0.53 * soft(this.since, holds, holds + rests)
		const row = this.motion.sample('parry', share)
		const base = [seen.body.x, seen.body.y, seen.body.z] satisfies Vec3
		const way = sub(base, seen.blade)
		if (long(way) < 2.53 && seen.blade[1] - base[1] < 1.82) {
			this.target = Option.some(seen.blade)
			this.contact = soft(this.since, 0, 0.052) * (1 - soft(this.since, holds, holds + 0.113))
		}
		if (this.snapped < 0.23) {
			row.blend(this.motion.sample('counter', 0.14 * soft(this.snapped, 0, 0.17)), soft(this.snapped, 0, 0.185))
			this.contact *= 1 - soft(this.snapped, 0, 0.07)
		}
		return row
	}

	// Down on the sword's point, while the ink leaves the armour.
	private kneel(share: number, gone: number) {
		const row = this.motion.sample('kneel', share)
		const plants = soft(share, 0.52, 0.79)
		row.set(PART.empty, gone)
		row.put(PART.hand, between(row.vec(PART.hand), [0, 0.95, 0.595], plants))
		row.put(PART.blade, unit(between(row.vec(PART.blade), [0, -1, 0], plants)))
		row.move(Number.increment(PART.hips), -0.37 * gone)
		row.move(PART.hips + 2, -0.142 * gone)
		row.move(Number.increment(PART.pelvis), 0.76 * gone)
		row.move(Number.increment(PART.chest), 0.85 * gone)
		row.move(Number.increment(PART.head), 0.98 * gone)
		return row
	}

	private fall() {
		return this.kneel(this.since / 0.52, soft(this.since, 1.17, 1.948))
	}

	private rise(body: Body) {
		const row = this.kneel(1 - soft(this.since, 0.36, 0.91), 1 - soft(this.since, 0, 0.34))
		const stands = body.isFighting ? this.stride.guard(this.time) : this.stride.rest(this.time)
		row.blend(stands, soft(this.since, 0.736, 0.918), [PART.hips, PART.hand])
		return row
	}

	private passFrom(before: Row, row: Row) {
		if (this.since >= this.fade) return
		const share = soft(this.since / this.fade)
		if (Math.abs(before.read(PART.carry) - row.read(PART.carry)) <= 0.25) {
			row.blend(before, 1 - share)
			return
		}
		// On its way to or from the shoulder the sword swings past the head, not through it.
		const isDrawing = row.read(PART.carry) < 0.5
		const stowed = isDrawing ? before : row
		const drawn = isDrawing ? row : before
		const out = isDrawing ? share : 1 - share
		const blade = unit(add(between(stowed.vec(PART.blade), drawn.vec(PART.blade), out), SWINGS, 3.7 * out * (1 - out)))
		const hand = between(PASSES, drawn.vec(PART.hand), out)
		const bow = Math.sin(out * Math.PI)
		const hold = Option.getOrElse(stowed.hold, () => stowed.read(PART.hand))
		row.blend(before, 1 - share)
		row.put(PART.blade, blade)
		row.put(PART.hand, [hand[0] - 0.166 * bow, hand[1] + 0.12 * bow, hand[2]])
		row.set(PART.carry, 1 - soft(out, 0, 0.38))
		row.stow(hold)
	}

	private face(seen: Seen, dt: number, speed: number) {
		const running = speed > 0.4 ? Math.atan2(seen.body.dx, seen.body.dz) : seen.body.yaw
		const ahead = seen.body.act.kind === 'dodge' ? seen.body.yaw : running
		const aim = seen.body.isFighting ? Math.atan2(seen.foe.at[0] - seen.body.x, seen.foe.at[2] - seen.body.z) : ahead
		const angle = wrap(aim - this.yaw)
		this.stride.turn(angle, seen.body.isFighting ? 0 : speed, this.active)
		const rate = seen.body.isFighting ? 37 : 16
		this.yaw += angle * (this.isFirst ? 1 : 1 - Math.exp(-dt * rate))
	}

	// Seconds into the move: the rules' own count where they have one, held at the blow while both bodies stand still.
	private tick(body: Body) {
		const isFrozen = body.isFighting && body.stop > 0
		const isTold = body.isFighting || isBlow(this.mode)
		this.lastSince = this.since
		this.since += this.active
		if (isTold && !isFrozen && (isBlow(this.mode) || this.mode === 'dodge' || this.mode === 'hurt')) {
			this.since = body.act.since
		}
		if (isFrozen && isBlow(this.mode) && body.act.since >= this.stroke.arrives) {
			this.since = clamp(this.since, this.stroke.arrives, this.stroke.arrives + 0.006)
		}
		this.lastTold = isTold ? body.act.since : 0
	}

	private isFresh(mode: Mode, body: Body) {
		if (this.isNew || mode !== this.mode) return true
		if (!isBlow(mode)) return false
		return this.stroke.isAnother(body.act.swing) || (mode === 'light' && body.act.since < this.lastTold - 0.05)
	}

	private count(body: Body) {
		if (!body.isFighting) return
		if (body.parries > this.parries) this.snapped = 0
		this.parries = body.parries
	}

	// Every step of the rules. The pose it leads to is told back with `finish`.
	step(seen: Seen, dt: number) {
		const base = [seen.body.x, seen.body.y, seen.body.z] satisfies Vec3
		const speed = Math.hypot(seen.body.dx, seen.body.dz)
		this.news = []
		this.gusts = []
		this.contact = 0
		this.isFirst = false
		if (
			seen.body.isJumped ||
			Option.match(this.last, {onNone: Function.constTrue, onSome: last => long(sub(last, base)) > FAR})
		) {
			this.reset(
				seen.body.isFighting ? Math.atan2(seen.foe.at[0] - seen.body.x, seen.foe.at[2] - seen.body.z) : seen.body.yaw
			)
		}
		this.last = Option.some(base)
		this.active = seen.body.isFighting && seen.body.stop > 0 ? dt * 0.12 : dt
		this.time += this.active
		this.stroke.rest(this.active)
		this.snapped += this.active
		this.count(seen.body)
		this.face(seen, dt, speed)
		const mode = this.nextMode(seen.body, speed)
		if (this.isFresh(mode, seen.body)) this.begin(mode, seen.body)
		this.tick(seen.body)
		this.target = seen.body.isFighting
			? Option.some([
					seen.body.x + 0.62 * (seen.foe.at[0] - seen.body.x),
					seen.body.y + 1.12,
					seen.body.z + 0.62 * (seen.foe.at[2] - seen.body.z)
				])
			: Option.none()
		const row = this.play(seen, {
			ahead: seen.body.dx * Math.sin(this.yaw) + seen.body.dz * Math.cos(this.yaw),
			aside: seen.body.dx * Math.cos(this.yaw) - seen.body.dz * Math.sin(this.yaw),
			dt,
			speed
		})
		for (const before of Option.toArray(this.before)) this.passFrom(before, row)
		this.row = Option.some(row)
		return row
	}

	// What a blow does once its steel is where it belongs.
	finish(tip: Vec3, floor: number) {
		if (!isBlow(this.mode)) return
		const power = this.mode === 'heavy' ? 1.72 : 1
		if (this.hasPassed(this.stroke.arrives)) this.gust(this.ahead, power)
		if (Option.exists(this.stroke.slams, moment => this.hasPassed(moment))) {
			this.tell('slam', [tip[0], floor, tip[2]], this.mode === 'heavy' ? 2 : 1)
		}
	}
}
