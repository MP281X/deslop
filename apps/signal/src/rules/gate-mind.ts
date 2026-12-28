// The Doorman has one phrase of ten blows, and another once half his life is gone. He never hops and never climbs: he
// walks up behind his door, takes his time after each blow, and is open only to who got out of its way.
import {Array, Function, Number, Option} from 'effect'

import {exactCos, exactHypot, exactSin} from './exact.ts'
import type {Fighter} from './fighter.ts'
import {clamp, smaller, wrap} from './math.ts'
import {DT, Mind} from './mind.ts'
import type {Dice, Table} from './mind.ts'
import type {Slab} from './slab.ts'
import type {Tape} from './tape.ts'

const PACE = 2.4
const FIRST = ['slam', 'mow', 'shove', 'late', 'slide', 'drop', 'shove', 'slam', 'mow', 'late'] as const
const SECOND = ['jab', 'arm', 'crush', 'wheel', 'slide', 'drop', 'jab', 'arm', 'crush', 'wheel', 'arm', 'jab'] as const
// How near he comes for a blow, in metres, and how near for every other one.
const REACHES: Record<string, number> = {jab: 3.6, shove: 2.65, slide: 5.8}
// Metres he looks and strikes higher than the others.
const TALLER = 1.6
// Radians he may be off from who he strikes at.
const FACES = 0.32

export class GateMind extends Mind {
	protected readonly pairs = false
	private readonly door: Slab
	// The blow of the phrase that comes next.
	private beat = 0
	private second = false

	constructor(me: Fighter, door: Slab, table: Table, dice: Dice) {
		super(me, table, dice, PACE)
		this.door = door
		this.wait = 0.82
	}

	private get next() {
		const phrase = this.second ? SECOND : FIRST
		return phrase[this.beat % phrase.length] ?? 'slam'
	}

	protected carryOut() {
		this.attack(this.next)
	}

	private attack(move: string) {
		this.beat = Number.increment(this.beat)
		this.me.strike(move)
		// The long push starts just as early from close by, but gets there sooner.
		if (move === 'slide') this.me.act.arrivesAt(clamp(0.615 + 0.102 * this.me.range, 0.82, 1.22))
		this.me.faceTo(this.me.toward)
		this.t = 0
		this.wait = 0.18 + this.dice.roll() * 0.26
		this.commit(move, this.table.chronicle.tick, this.me.act.rate)
	}

	protected override think() {
		this.me.want.put(0, 0, 0)
		if (this.me.foe.dead) return
		this.engage(this.me.range, this.me.toward)
	}

	protected engage(range: number, to: number) {
		this.me.faceTo(to)
		if (this.me.act.on) return
		if (!this.second && this.me.hp <= this.me.full * 0.5) this.turnsRound()
		this.t += DT
		const far = REACHES[this.next] ?? 3.27
		const off = wrap(to - this.me.yaw)
		if (Math.abs(off) < FACES) {
			if (this.strikes(range, far, to)) return
		} else if (this.t > this.wait + FACES && range < far + 0.5) {
			// A foot planted beside a step can prevent the last of the turn: he moves the other one out.
			this.goes(to, {aside: off > 0 ? 1.6 : -1.6, on: -1})
			return
		}
		this.goes(to, {aside: 0, on: this.step(range, far)})
	}

	private strikes(range: number, far: number, to: number) {
		// Where he cannot take another step he reaches across with the longer push.
		const stands = exactHypot(this.me.velocity.x, this.me.velocity.z) < 0.8
		const across = range > far && range <= 5.8 && this.t > this.wait + 0.6 && stands
		if (this.t <= this.wait || (range > far && !across) || !this.isFree()) return false
		const free = Array.findFirst([across ? 'slide' : this.next, 'jab', 'shove'], name => this.door.hasRoomFor(name))
		if (Option.isNone(free) && this.t < this.wait + 0.86) this.goes(to, {aside: this.side, on: -1.6})
		else this.attack(Option.getOrElse(free, Function.constant('shove')))
		return true
	}

	// Half his life is gone: he turns to the other phrase.
	private turnsRound() {
		this.second = true
		this.beat = 0
		this.wait = 1.4
		this.t = 0
		this.table.chronicle.say('turn', this.me)
	}

	private isFree() {
		return this.turn() && this.me.clear(TALLER) && !this.me.foe.act.def.lying
	}

	private step(range: number, far: number) {
		if (!this.me.clear(TALLER)) return PACE
		if (range > far - 0.3) return smaller(3.2, 1.3 + (range - far) * 0.75)
		return range < 1.9 ? -1.4 : 0
	}

	private goes(to: number, way: {readonly aside: number; readonly on: number}) {
		const s = exactSin(to)
		const c = exactCos(to)
		this.me.want.put(s * way.on + c * way.aside, 0, c * way.on - s * way.aside)
		this.detour.bend(this.me, DT)
	}

	override keep(tape: Tape) {
		super.keep(tape)
		this.beat = tape.num(this.beat)
		this.second = tape.flag({on: this.second})
	}
}
