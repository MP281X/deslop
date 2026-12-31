// One move of one body while it lasts.
import {Array, Predicate, String} from 'effect'

import {larger, smaller} from './math.ts'
import {NOTHING} from './motion.ts'
import type {Motion, StepOptions} from './motion.ts'
import {Slots} from './slots.ts'
import type {Tape} from './tape.ts'

// No move has more steps than these.
const STEPS = [0, 1, 2, 3] as const

// Which motion it is, where in it he begins, which way and how far it goes, and what it came out of.
export type StartOptions = {
	readonly as?: string
	readonly dir?: number
	readonly from?: string
	readonly reach?: number
	readonly t?: number
}
export class Step {
	done = false
	readonly plan: StepOptions
	z: number

	constructor(plan: StepOptions) {
		this.plan = plan
		this.z = plan.z
	}

	due(time: number) {
		return !this.done && time >= this.plan.at
	}

	take() {
		this.done = true
		return this.plan
	}

	keep(tape: Tape) {
		this.done = tape.flag({on: this.done})
		this.z = tape.num(this.z)
	}
}

const NO_STEP = new Step({at: 0, foot: 0, high: 0, strike: 0, till: 0, trail: 0, x: 0, z: 0})

// Where a move sends a foot, kept by the foot: the move may be over before it lands.
export class Plan {
	on = false
	part = 1
	splays = true
	strike = 0
	x = 0
	yaw = 0
	z = 0

	set(step: Step) {
		this.on = true
		this.part = step.plan.part ?? 1
		this.splays = Predicate.isUndefined(step.plan.yaw)
		this.strike = step.plan.strike
		this.x = step.plan.x
		this.yaw = step.plan.yaw ?? 0
		this.z = step.z
	}

	drop() {
		this.on = false
	}

	keep(tape: Tape) {
		this.on = tape.flag({on: this.on})
		this.part = tape.num(this.part)
		this.splays = tape.flag({on: this.splays})
		this.strike = tape.num(this.strike)
		this.x = tape.num(this.x)
		this.yaw = tape.num(this.yaw)
		this.z = tape.num(this.z)
	}
}

// The blow that struck: from where, how strong, and whether it drove up or down.
export class Hit {
	power = 0
	side = 0
	up = 0
	x = 0
	z = 0

	keep(tape: Tape) {
		this.power = tape.num(this.power)
		this.side = tape.num(this.side)
		this.up = tape.num(this.up)
		this.x = tape.num(this.x)
		this.z = tape.num(this.z)
	}
}

export class Act {
	// Who got out of it in time, a bit for each: that leaves its owner open.
	private readonly answered = new Slots()
	boom = false
	// When it arrives, for the sign before it.
	contact: number
	readonly def: Motion
	dir: number
	first = -1
	from: string
	halt = false
	// Thrown out from under a door: nothing slows him before he is clear of it.
	hurled = false
	held = 0
	readonly hit = new Hit()
	let = false
	level = 0
	// Whom it has struck, a bit for each: nobody twice.
	private readonly met = new Slots()
	readonly name: string
	readonly on: boolean
	rate = 1
	reach: number
	ring = 0
	sign = false
	// It went through one who stood as a line.
	slipped = false
	readonly steps: readonly Step[]
	struck = false
	t: number
	told = false
	wait = false
	// Seconds its beat waited for the other.
	waited = 0

	constructor(name: string, def: Motion = NOTHING, options: StartOptions = {}) {
		this.contact = def.touch
		this.def = def
		this.name = name
		this.on = String.isNonEmpty(name)
		this.steps = Array.map(def.steps, plan => new Step(plan))
		this.dir = options.dir ?? 0
		this.from = options.from ?? ''
		this.reach = options.reach ?? 1
		this.t = options.t ?? 0
	}

	// A cut of the hero's chain, or the one out of a jump.
	get cuts() {
		return String.includes(this.name, 'cut')
	}

	// The last cut of the chain: whoever stands through the others does not stand through this one.
	get ends() {
		return this.name === 'cut3'
	}

	// Its edge has not yet come to where it cuts.
	get early() {
		return this.def.power > 0 && this.t < (this.def.falls > 0 ? 0 : this.def.bite[0])
	}

	// Thrown out of balance: on its way down to the knee, and there.
	get reels() {
		return this.name === 'stagger' && !this.halt
	}

	get knelt() {
		return this.name === 'stagger' && this.halt
	}

	// On the hook's rope: his own, or another's.
	get hauls() {
		return this.name === 'haul'
	}

	get flies() {
		return this.hauls || this.name === 'tow'
	}

	// Held back, waiting to be let go.
	get loads() {
		return this.def.hold > 0 && !this.let
	}

	get winds() {
		return this.loads && this.def.power > 0
	}

	// Its legs run by themselves.
	get roams() {
		return this.t >= this.def.roams[0] && this.t < this.def.roams[1]
	}

	// A long blow that goes past the other.
	get runs() {
		return this.def.roams[1] < Infinity
	}

	// Its knee has begun to give.
	get sinks() {
		return this.kneels && this.t > this.def.gives - 0.04
	}

	get kneels() {
		return this.def.kneel >= 0
	}

	hasMet(slot: number) {
		return this.met.has(slot)
	}

	meets(slot: number) {
		this.met.add(slot)
		this.struck = true
	}

	// Nobody it has gone past is caught by its trailing edge.
	passes(slot: number) {
		this.met.add(slot)
	}

	misses(slot: number) {
		this.answered.add(slot)
	}

	catches(slot: number) {
		this.answered.drop(slot)
	}

	missed(slot: number) {
		return this.answered.has(slot)
	}

	// A door swung past somebody lays its owner open once it has gone through.
	get bare() {
		return this.answered.any && this.t > this.def.bite[1]
	}

	hurl() {
		this.hurled = true
	}

	arrivesAt(time: number) {
		this.contact = time
	}

	// It waits for the other, going no further than a moment.
	lingers(dt: number, till = Infinity) {
		this.waited += dt
		this.t = smaller(this.t, till)
	}

	goesAt(rate: number) {
		this.rate = rate
	}

	reaches(far: number) {
		this.reach = far
	}

	heads(dir: number) {
		this.dir = dir
	}

	quakes() {
		this.boom = true
	}

	stand() {
		this.halt = true
	}

	// Back to where the blow is wound up.
	wound() {
		this.t = this.def.hold
	}

	// A blow that is wound up, and its last moments before it leaves.
	get heavy() {
		return this.def.hold > 0 && this.def.power > 0
	}

	// Seconds until a moment of it, also through a wait drawn out.
	until(moment: number) {
		const [from, till] = this.def.stretch
		const left = (moment - this.t) / this.rate
		return this.t >= from && this.t < till ? (till - this.t) / this.rate + (moment - till) : left
	}

	// A sheet over him or flat on the ground.
	get soars() {
		return this.t > this.def.soars.over && this.t < this.def.soars.up
	}

	get liesFlat() {
		return this.t > this.def.soars.lands && this.t < this.def.soars.up
	}

	slips() {
		this.slipped = true
	}

	get leaves() {
		return this.heavy && this.let && this.t > this.def.hold && this.t < this.def.hold + 0.03
	}

	// On its way forward.
	get lunges() {
		return this.def.lunge.to > 0 && this.t < this.def.lunge.to
	}

	// A short way on is over sooner.
	get pace() {
		if (!(this.def.snap && this.lunges && this.t >= this.def.lunge.from)) return this.rate
		const far = larger(0.01, this.def.lunge.far * Math.abs(this.reach))
		return this.rate * smaller(1, (22 * (this.def.lunge.to - this.def.lunge.from)) / far)
	}

	pass(by: number, dt: number, longest: number) {
		this.t += by
		if (!this.loads || this.t <= this.def.hold) return
		this.wound()
		this.held += dt
		if (this.held > longest) this.let = true
	}

	keep(tape: Tape) {
		this.answered.keep(tape)
		this.boom = tape.flag({on: this.boom})
		this.contact = tape.num(this.contact)
		this.dir = tape.num(this.dir)
		this.first = tape.num(this.first)
		this.halt = tape.flag({on: this.halt})
		this.held = tape.num(this.held)
		this.hurled = tape.flag({on: this.hurled})
		this.hit.keep(tape)
		this.let = tape.flag({on: this.let})
		this.level = tape.num(this.level)
		this.met.keep(tape)
		this.rate = tape.num(this.rate)
		this.reach = tape.num(this.reach)
		this.ring = tape.num(this.ring)
		this.sign = tape.flag({on: this.sign})
		this.slipped = tape.flag({on: this.slipped})
		// The same length for every move: whatever is kept after it has its place.
		for (const nth of STEPS) (this.steps[nth] ?? NO_STEP).keep(tape)
		this.struck = tape.flag({on: this.struck})
		this.t = tape.num(this.t)
		this.told = tape.flag({on: this.told})
		this.wait = tape.flag({on: this.wait})
		this.waited = tape.num(this.waited)
	}
}
