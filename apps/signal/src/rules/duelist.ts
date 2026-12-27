// A knight in a fight. Their own machine plays them, and decides at the moment the blade arrives whether they turned it, dodged it or were hit.
import {Array, Predicate, Function, Number, Option, Schema, Struct, Tuple, pipe} from 'effect'

import {Happening, LIFE, RESTING} from './body.ts'
import type {Act, ActPhase} from './body.ts'
import {Dash} from './dash.ts'
import {nearSword, reaches, touches} from './edge.ts'
import {APART, Deed, isCutting, isWithin, secondsOf, signOf, wayTo} from './foe.ts'
import type {Foe, How} from './foe.ts'
import {submerged} from './ink.ts'
import type {Vec3} from './math.ts'
import {clamp, lerp} from './math.ts'
import {standOn} from './place.ts'
import type {Place} from './place.ts'
import type {Timeline} from './timeline.ts'
import {ATTACKS, DODGE, DT, EDGE, HEAVY, HURT, KO, LIGHT, PARRY, STOPS, ticksIn} from './timings.ts'

import type {Pose} from '#rules/pose.ts'

// Closer than this a lunge stops.
const FLIGHT = 0.71
const TOUCHES = 1.93
// Whoever saw less of a warning than this could not have answered it.
const FAIR = ticksIn(0.25)

export type Want = typeof Want.Type
export const Want = Schema.Literals(['cut', 'dodge', 'heavy', 'parry', 'jump'])

type Kind = typeof Kind.Type
const Kind = Schema.Literals(['deflect', 'dodge', 'heavy', 'hurt', 'jump', 'ko', 'light', 'ready', 'rise'])

type Buffered = {
	readonly isHeld: boolean
	readonly left: number
	readonly want: Want
	readonly way: Option.Option<readonly [number, number]>
}

export class Duelist {
	binding = false
	charge = 0
	// How many deeds it did.
	counted = 0
	hp = LIFE
	id: number
	isHolding = false
	parries = 0
	swing = 0
	x = 0
	y = 0
	yaw = 0
	z = 0

	private age = 0
	private answered = 0
	private covered = 0
	private launch = 0
	private intercept = false
	private wound = Option.none<{blow: number; hp: number; tick: number}>()
	// The first friend into the arc has already stopped it. A later
	// collision predicted here cannot cost life, even if it looked fatal.
	protectedBy(deed: Deed) {
		const hurt = Option.getOrUndefined(this.wound)
		if (Predicate.isUndefined(hurt)) return
		if (
			!Predicate.isTagged(deed, 'Answered') ||
			(deed.how !== 'parry' && deed.how !== 'catch' && deed.how !== 'pin') ||
			deed.blow !== hurt.blow ||
			deed.tick > hurt.tick
		) {
			return
		}
		this.wound = Option.none()
		this.hp = hurt.hp
		if (this.kind === 'ko' || this.kind === 'hurt') {
			this.turnTo('ready')
			this.stopLeft = 0
			this.recoil = {left: 0, x: 0, z: 0}
		}
	}
	private buffer = Option.none<Buffered>()
	private dash = Option.none<Dash>()
	private dashWay = {x: 0, z: 0}
	private deeds: readonly Deed[] = []
	private happenings: readonly Happening[] = []
	private hasHit = false
	private heat = 0
	private isFast = false
	private isHeld = false
	private isLoaded = false
	private kind: Kind = 'ready'
	private phase: ActPhase = 'none'
	private readonly place: Place
	private recoil = {left: 0, x: 0, z: 0}
	private recover = PARRY.shortestRest
	private seen = {blow: 0, steps: 0}
	private stopLeft = 0
	private wasInReach = false
	private window = PARRY.longest

	constructor(place: Place, id: number) {
		this.place = place
		this.id = id
	}
	// Steps into a fight where a run ended.
	enter(at: {readonly x: number; readonly y: number; readonly z: number}, foe: Foe) {
		this.x = at.x
		this.y = at.y
		this.z = at.z
		this.yaw = wayTo(at, foe).yaw
		this.answered = Number.decrement(foe.blow)
		this.seen = {blow: foe.blow, steps: 0}
		this.turnTo('ready')
		this.buffer = Option.none()
		this.recoil = {left: 0, x: 0, z: 0}
		this.stopLeft = 0
	}

	// Goes on counting deeds from where a server that knows this knight left off.
	countOn(from: number) {
		this.counted = Number.max(this.counted, from)
	}

	// What it did since it was last asked, and what there is to see and hear of it.
	take() {
		const taken = {deeds: this.deeds, happenings: this.happenings}
		this.deeds = []
		this.happenings = []
		return taken
	}

	private say(happening: Happening) {
		this.happenings = [...this.happenings, happening]
	}

	get isStanding() {
		return this.kind !== 'ko' && this.kind !== 'rise'
	}

	get isWhiffing() {
		return this.phase === 'whiff'
	}

	get isBusy() {
		const since = this.age * DT
		if (this.kind === 'ready') return false
		if (this.kind === 'dodge') return since < DODGE.moves
		return !this.isRecovered()
	}

	// Read once next step; never hold across a recovery.
	ask(want: Want, way: Option.Option<readonly [number, number]>) {
		if (!this.canAct() || Option.isSome(this.buffer)) return
		if (want === 'parry') this.heat = Number.min(3, this.heat + PARRY.heat)
		this.buffer = Option.some({isHeld: this.isHolding, left: 1, want, way})
	}

	// Hot metal hurts in a fight too.
	scald() {
		this.hp = Number.max(0, this.hp - 18)
	}

	private turnTo(kind: Kind, phase: ActPhase = 'none') {
		this.kind = kind
		this.phase = phase
		this.age = 0
	}

	step(stick: {readonly x: number; readonly z: number}, timeline: Timeline) {
		const foe: Foe = timeline.foe
		if (Option.isSome(signOf(foe))) {
			this.seen = {blow: foe.blow, steps: this.seen.blow === foe.blow ? Number.increment(this.seen.steps) : 1}
		}
		if (this.stopLeft > 0) {
			this.stopLeft = Number.decrement(this.stopLeft)
			return
		}
		this.heat = Number.max(0, this.heat - DT / PARRY.heat)
		if (this.recoil.left > 0) {
			const fade = Math.exp(-11 * DT)
			this.move(this.recoil, 6.5 * DT)
			this.recoil = {left: Number.decrement(this.recoil.left), x: this.recoil.x * fade, z: this.recoil.z * fade}
		}
		if (this.canAct() && foe.action !== 'fallen') {
			const asked = this.buffer
			this.buffer = Option.none()
			Option.map(asked, one => {
				this.intercept = timeline.tick - this.covered < 20 && this.covered > 0
				this.begin(one, stick, foe)
			})
		}
		this.buffer = pipe(
			this.buffer,
			Option.map(one => ({...one, left: Number.decrement(one.left)})),
			Option.filter(one => one.left > 0)
		)
		this.age = Number.increment(this.age)
		this.goOn(stick, timeline)
		if (submerged(timeline.foe, this.x, this.z) && this.kind === 'ready') {
			this.move(wayTo(this, timeline.foe), 0.84 * DT)
		}
		this.keepApart(timeline.foe)
		if (foe.kind === 'doorman') this.judge(timeline)
		const at = standOn(this.place, this, 0.451)
		this.x = at[0]
		this.y = at[1] + this.lift
		this.z = at[2]
	}

	get lift() {
		if (this.kind === 'hurt') return this.launch * Math.sin(Math.PI * clamp((this.age * DT) / this.total))
		if (this.kind !== 'jump') return 0
		const t = this.age * DT
		return 10 * t * (FLIGHT - t)
	}

	private move(way: {readonly x: number; readonly z: number}, by: number) {
		this.x += way.x * by
		this.z += way.z * by
	}

	private keepApart(foe: Foe) {
		const way = wayTo(this, foe)
		if (foe.kind === 'doorman' && foe.action !== 'fallen') {
			// Leave room for his knuckles and the two ends of the door when he turns it flat.
			const across = Math.abs(Math.sin(way.yaw - foe.yaw))
			const slide = foe.action === 'attack' && foe.attack === 'slide' ? clamp((secondsOf(foe) - 0.72) * 5) : 0
			const gap = Number.max(2.36 + 0.56 * across, 2.36 + 0.58 * slide)
			if (way.far < gap) this.move(way, way.far - gap)
			return
		}
		if (way.far < APART && this.isStanding && foe.action !== 'fallen') this.move(way, (way.far - APART) / 2)
	}

	private isRecovered() {
		return (this.kind === 'light' || this.kind === 'heavy') && this.phase === 'recover' && this.age * DT >= this.total
	}

	private canAct() {
		return this.kind === 'ready' || (this.kind === 'dodge' && this.age * DT >= DODGE.moves) || this.isRecovered()
	}

	private begin(asked: Buffered, stick: {readonly x: number; readonly z: number}, foe: Foe) {
		const way = wayTo(this, foe)
		this.yaw = way.yaw
		if (asked.want === 'jump') {
			this.turnTo('jump', 'active')
		} else if (asked.want === 'parry') {
			this.parry()
		} else if (asked.want === 'dodge') {
			const back = {x: -way.x * 0.55 - way.z * 0.84, z: -way.z * 0.55 + way.x * 0.84}
			const steered = Math.hypot(stick.x, stick.z) < 0.15 ? back : stick
			const to = Option.match(asked.way, {onNone: () => steered, onSome: given => ({x: given[0], z: given[1]})})
			this.turnTo('dodge', 'active')
			this.dash = Option.some(new Dash(this.place.ground, [this.x, this.y, this.z], [to.x, to.z], Option.some(foe)))
			this.dashWay = to
			this.say(Happening.cases.Dodged.make({at: [this.x, this.y, this.z], by: this.id, dx: to.x, dz: to.z}))
			this.wasInReach =
				foe.kind === 'doorman' ? isWithin(foe, this.id, this) : way.far <= ATTACKS[foe.attack].reach + 0.17
		} else {
			this.swingAt(asked, foe)
		}
	}

	private parry() {
		const heat = clamp((this.heat - PARRY.heat) / 1.8)
		const window = lerp(PARRY.longest, PARRY.shortest, heat)
		this.window = window + 0.135
		this.recover = lerp(PARRY.shortestRest, PARRY.longestRest, heat)
		this.turnTo('deflect', 'active')
	}

	private swingAt(asked: Buffered, foe: Foe) {
		// Only an explicit heavy command spends the opening.
		const isHeavy = asked.want === 'heavy'
		if (isHeavy) {
			this.isLoaded = this.charge >= 1
			this.charge = Number.max(0, Number.decrement(this.charge))
			this.isFast = foe.action === 'open'
			this.isHeld = asked.isHeld
		}
		this.hasHit = false
		this.swing = Number.increment(this.swing)
		this.turnTo(isHeavy ? 'heavy' : 'light', 'windup')
		this.say(
			Happening.cases.Swung.make({
				arrives: this.windup + EDGE.hero * (isHeavy ? HEAVY.active : LIGHT.active),
				at: [this.x, this.y, this.z],
				by: this.id,
				isHeavy
			})
		)
	}

	private advance(stick: {readonly x: number; readonly z: number}, timeline: Timeline) {
		const toward = wayTo(this, timeline.foe)
		if (stick.x * toward.x + stick.z * toward.z > 0.82 && timeline.foe.action === 'attack') this.covered = timeline.tick
		this.move(stick, 4.3 * DT)
		this.yaw = wayTo(this, timeline.foe).yaw
	}
	private goOn(stick: {readonly x: number; readonly z: number}, timeline: Timeline) {
		const since = this.age * DT
		if (this.kind === 'ready') {
			this.advance(stick, timeline)
		} else if (this.kind === 'jump') {
			this.move(stick, 4.3 * DT)
			if (since >= FLIGHT) this.turnTo('ready')
		} else if (this.kind === 'deflect') {
			this.guard(timeline, since)
		} else if (this.kind === 'dodge') {
			this.dodgeOn(since)
		} else if (this.kind === 'light' || this.kind === 'heavy') {
			this.swingOn(timeline)
		} else if (this.kind === 'hurt') {
			if (since >= (this.phase === 'crush' ? HURT.crush : HURT.stun)) this.turnTo('ready')
		} else {
			this.rise(since)
		}
	}

	private rise(since: number) {
		if (this.kind === 'ko') {
			if (since >= KO.lies) {
				this.turnTo('rise')
				this.hp = LIFE
				this.charge = 0
			}
		} else if (since >= KO.rises) {
			this.turnTo('ready')
		}
	}

	private guard(timeline: Timeline, since: number) {
		if (timeline.foe.kind !== 'reaper' || timeline.foe.sequence !== this.id) {
			this.deflectOn(timeline.foe)
			return
		}
		if (this.binding) {
			this.window = since + 0.05
			return
		}
		this.answer(timeline, 'release')
		this.turnTo('ready')
	}
	private deflectOn(foe: Foe) {
		const since = this.age * DT
		this.yaw = wayTo(this, foe).yaw
		if (since >= this.window) this.phase = 'recover'
		if (since >= this.window + this.recover) this.turnTo('ready')
	}

	private dodgeOn(since: number) {
		const at = Option.match(this.dash, {
			onNone: () => Tuple.make(this.x, this.y, this.z),
			onSome: dash => dash.spotAt(since)
		})
		this.x = at[0]
		this.z = at[2]
		this.phase = since < DODGE.evades ? 'active' : 'recover'
		if (since >= DODGE.moves + DODGE.rests) this.turnTo('ready')
	}

	private get windup() {
		if (this.kind === 'light') return LIGHT.windup
		return this.isFast || this.isHeld ? HEAVY.fastWindup : HEAVY.windup
	}

	private get blow() {
		return this.kind === 'heavy' ? HEAVY : LIGHT
	}

	private windUp(foe: Foe) {
		const windup = this.windup
		const way = wayTo(this, foe)
		this.yaw = way.yaw
		// A long evasion that worked buys the way back.
		if (foe.kind === 'doorman' && foe.action === 'open' && way.far < 5.2) {
			this.move(way, clamp(way.far - 2.36, 0, DT * 12))
		} else if (this.kind === 'heavy' && this.isFast && foe.opened === 'dodge' && way.far > 2.047) {
			this.move(way, Number.min(way.far - 2.047, DT * 20.8))
		} else if (this.age * DT > windup * 0.45 && way.far > TOUCHES + 0.02) {
			this.move(way, ((this.blow.lunge * 0.65) / (windup * 0.55)) * DT)
		}
	}

	// The blade is out, and this much of its way is behind it.
	private strike(timeline: Timeline) {
		const blow = this.blow
		const way = wayTo(this, timeline.foe)
		if (this.phase !== 'active' && timeline.foe.ink > 0) {
			this.do(Deed.cases.Painted.make({...this.now(timeline), yaw: this.yaw}), timeline)
		}
		this.phase = 'active'
		if (way.far > TOUCHES) this.move(way, ((blow.lunge * 0.35) / blow.active) * DT)
	}

	private swingOn(timeline: Timeline) {
		const foe: Foe = timeline.foe
		const blow = this.blow
		const since = this.age * DT
		const windup = this.windup
		if (since < windup) {
			this.windUp(foe)
			return
		}
		if (since < windup + blow.active) {
			this.strike(timeline)
			return
		}
		if (this.phase === 'active') {
			this.phase = this.hasHit ? 'recover' : 'whiff'
			if (!this.hasHit) this.say(Happening.cases.Missed.make({at: [this.x, this.y, this.z], by: this.id}))
		}
		if (since >= windup + blow.active + blow.recovery + (this.hasHit ? 0 : blow.whiff)) this.turnTo('ready')
	}

	private cut(timeline: Timeline) {
		const isHeavy = this.kind === 'heavy'
		const way = wayTo(this, timeline.foe)
		this.hasHit = true
		const deed = Deed.cases.Cut.make({isHeavy, isLoaded: isHeavy && this.isLoaded, ...this.now(timeline)})
		this.do(deed, timeline)
		const outcome = Option.match(timeline.outcome(deed), {
			onNone: Function.constant('missed' as const),
			onSome: Struct.get('result')
		})
		if (outcome === 'blocked') {
			this.recoil = {left: ticksIn(0.18), x: way.x * -1.02, z: way.z * -1.02}
			this.stopLeft = ticksIn(0.117)
			return
		}
		const by = isHeavy ? 0.26 : 0.12
		const felt = isHeavy ? STOPS.heavy : STOPS.light
		this.recoil = {left: ticksIn(0.12), x: way.x * by, z: way.z * by}
		const stop = ticksIn(outcome === 'felled' ? STOPS.fall : felt)
		this.stopLeft = timeline.foe.second === 2 && timeline.foe.stop === 24 ? 22 : stop
	}

	private now(timeline: Timeline) {
		this.counted = Number.increment(this.counted)
		return {
			bearing: wayTo(timeline.foe, this).yaw,
			by: this.id,
			n: this.counted,
			tick: timeline.tick,
			x: this.x,
			z: this.z
		}
	}

	private do(deed: Deed, timeline: Timeline) {
		timeline.hear(deed)
		timeline.advance(timeline.tick)
		this.deeds = [...this.deeds, deed]
	}

	private get isEvading() {
		return this.kind === 'dodge' && this.age * DT <= DODGE.evades
	}

	// Run after IK and scenery, before presenting this tick. Network replays the
	// same timestamped deeds as before, not a second approximation of the rig.
	resolve(timeline: Timeline, pose: Pose, edge: readonly Vec3[], at: Vec3) {
		if (!this.isStanding || timeline.foe.action === 'fallen') return
		const radius = timeline.foe.kind === 'doorman' ? 1.06 : 0.56
		if (
			this.phase === 'active' &&
			(this.kind === 'light' || this.kind === 'heavy') &&
			!this.hasHit &&
			reaches(pose, at, radius)
		) {
			this.cut(timeline)
		}
		if (timeline.foe.kind === 'reaper') this.meet(timeline, pose, edge)
	}
	private expecting(f: Foe) {
		return (
			f.action === 'attack' &&
			f.sequence === 0 &&
			this.answered !== f.blow &&
			this.seen.blow === f.blow &&
			this.seen.steps >= FAIR
		)
	}
	private meet(timeline: Timeline, pose: Pose, edge: readonly Vec3[]) {
		const f: Foe = timeline.foe
		if (!this.expecting(f)) return
		const attack = ATTACKS[f.attack]
		const t = secondsOf(f) - attack.warn
		if (!Number.between(t, {maximum: attack.active, minimum: 0})) return
		this.contact(timeline, pose, edge, t)
	}
	private contact(timeline: Timeline, pose: Pose, edge: readonly Vec3[], t: number) {
		const f: Foe = timeline.foe
		const attack = ATTACKS[f.attack]
		const turning = this.kind === 'deflect' && this.phase === 'active' && this.age >= 5
		if (turning && attack.sign === 'white' && Array.some(edge, p => nearSword(pose, p, 0.155))) {
			this.answered = f.blow
			if (this.binding) this.answer(timeline, 'pin')
			else this.turnAside(timeline)
			return
		}
		if (!(this.isEvading && this.wasInReach && t > 0.135) && !Array.some(edge, p => touches(pose, p))) return
		this.answered = f.blow
		if (this.isEvading) this.answer(timeline, 'dodge')
		else this.suffer(timeline, turning ? 'crush' : 'hurt')
	}

	private isMetBy(foe: Foe) {
		if (!isCutting(foe) || this.answered === foe.blow || !this.isStanding) return false
		return isWithin(foe, this.id, this) || (this.isEvading && this.wasInReach)
	}

	private turnAside(timeline: Timeline) {
		const way = wayTo(timeline.foe, this)
		this.charge = Number.min(2, Number.increment(this.charge))
		this.heat = 0
		this.parries = Number.increment(this.parries)
		this.recoil = {left: 1, x: way.x * -0.25, z: way.z * -0.25}
		this.stopLeft = this.intercept && timeline.foe.target !== this.id ? 26 : ticksIn(STOPS.parried)
		this.turnTo('ready')
		this.answer(
			timeline,
			timeline.foe.kind === 'reaper' && timeline.foe.target !== this.id && this.intercept ? 'catch' : 'parry'
		)
	}

	// The blade is there: what this body does now is what counts, everywhere.
	private judge(timeline: Timeline) {
		const foe: Foe = timeline.foe
		if (!this.isMetBy(foe)) return
		this.answered = foe.blow
		if (this.seen.blow !== foe.blow || this.seen.steps < FAIR) return
		const isRed = ATTACKS[foe.attack].sign === 'red'
		const isTurning = this.kind === 'deflect' && this.phase === 'active'
		if (this.isEvading || this.clears(foe)) {
			this.charge = Number.min(2, this.charge + (isRed ? 1 : 0.5))
			this.answer(timeline, 'dodge')
		} else if (isTurning && !isRed) {
			this.turnAside(timeline)
		} else {
			this.suffer(timeline, isTurning ? 'crush' : 'hurt')
		}
	}

	private clears(foe: Foe) {
		return this.lift > 0.48 && (foe.attack === 'sweep' || foe.attack === 'arm' || foe.attack === 'drop')
	}

	private suffer(timeline: Timeline, how: How) {
		const attack = ATTACKS[timeline.foe.attack]
		const way = wayTo(timeline.foe, this)
		if (timeline.foe.kind === 'reaper') {
			this.wound = Option.some({blow: timeline.foe.blow, hp: this.hp, tick: timeline.tick})
		}
		this.hp = Number.max(0, this.hp - attack.damage)
		this.charge = Number.max(0, this.charge - 0.5)
		const lift = attack.sign === 'red' ? 1.19 : 0.37
		this.launch = timeline.foe.kind === 'reaper' ? lift : 0
		const force = this.launch > 0 ? attack.knock * 3.48 : attack.knock
		this.recoil = {left: ticksIn(0.34), x: way.x * force, z: way.z * force}
		this.buffer = Option.none()
		if (this.hp > 0) {
			this.stopLeft = ticksIn(STOPS.hurt)
			this.turnTo('hurt', how === 'crush' || this.launch > 1 ? 'crush' : 'stun')
			this.answer(timeline, how)
			return
		}
		this.stopLeft = ticksIn(STOPS.fall)
		this.turnTo('ko')
		this.answer(timeline, 'fall')
	}

	private answer(timeline: Timeline, how: How) {
		const deed = Deed.cases.Answered.make({blow: timeline.foe.blow, how, ...this.now(timeline)})
		this.do(deed, timeline)
	}

	private get total() {
		if (this.kind === 'dodge') return DODGE.moves + DODGE.rests
		if (this.kind === 'jump') return FLIGHT
		if (this.kind === 'ko') return KO.lies
		if (this.kind === 'rise') return KO.rises
		if (this.kind === 'deflect') return this.window + this.recover
		if (this.kind === 'hurt') return this.phase === 'crush' ? HURT.crush : HURT.stun
		if (this.kind === 'ready') return 0
		const whiff = this.phase === 'whiff' ? this.blow.whiff : 0
		return this.windup + this.blow.active + this.blow.recovery + whiff
	}

	get stop() {
		return this.stopLeft * DT
	}

	get act() {
		return {
			...RESTING,
			isBlocked: this.kind === 'dodge' && Option.exists(this.dash, dash => dash.isBlocked),
			isFast: this.kind === 'heavy' && this.isFast,
			isHeld: this.kind === 'heavy' && this.isHeld,
			isHolding: this.isHolding,
			kind: this.kind,
			left: Number.max(0, this.total - this.age * DT),
			phase: this.phase,
			recover: this.recover,
			since: this.age * DT,
			swing: this.swing,
			total: this.total,
			window: this.window,
			x: this.dashWay.x,
			z: this.dashWay.z
		} satisfies Act
	}
}
