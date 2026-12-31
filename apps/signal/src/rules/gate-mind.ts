// He strikes in phrases, blow after blow always in the same order, and turns to the next phrase as his life goes. He never
// hops and never climbs: he walks up, takes his time after each blow, and is open only to who got out of its way.
import {Array, Function, Number, Option} from 'effect'

import {exactCos, exactHypot, exactSin} from './exact.ts'
import {clamp, smaller, wrap} from './math.ts'
import {DT, Mind} from './mind.ts'
import type {Roll, Ways} from './mind.ts'
import type {Tape} from './tape.ts'

export type GateWays = Ways & {
	// The long push that goes across to him: how soon after its time he uses it instead of a step he cannot take, and when
	// it arrives, by how far it has to go. It starts just as early from close by, but gets there sooner.
	readonly across: {
		readonly after: number
		readonly arrives: {readonly from: number; readonly least: number; readonly metre: number; readonly most: number}
		readonly blow: string
	}
	// What he strikes with where the next blow has no room, the first that has some; the last one always goes.
	readonly close: readonly [string, string]
	// Radians he may be off from who he strikes at.
	readonly faces: number
	// His phrases, and below which share of his life each begins.
	readonly phrases: Array.NonEmptyReadonlyArray<{readonly below: number; readonly blows: readonly string[]}>
	// How near he comes for a blow, in metres, and how near for every other one.
	readonly reach: {readonly blows: Readonly<Record<string, number>>; readonly usual: number}
	// Metres he looks and strikes higher than the others.
	readonly taller: number
	// Seconds he takes after a blow, and before a new phrase.
	readonly waits: {readonly blow: Roll; readonly phrase: number}
}

export class GateMind extends Mind<GateWays> {
	// The blow of the phrase that comes next.
	private beat = 0
	private phrase = 0

	private get next() {
		const phrase = this.ways.phrases[this.phrase] ?? this.ways.phrases[0]
		return phrase.blows[this.beat % phrase.blows.length] ?? this.ways.close[1]
	}

	protected carryOut() {
		this.attack(this.next)
	}

	private attack(move: string) {
		this.beat = Number.increment(this.beat)
		this.me.strike(move)
		if (move === this.ways.across.blow) {
			const how: GateWays['across']['arrives'] = this.ways.across.arrives
			this.me.act.arrivesAt(clamp(how.from + how.metre * this.me.range, how.least, how.most))
		}
		this.me.faceTo(this.me.toward)
		this.t = 0
		this.wait = this.draw(this.ways.waits.blow)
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
		if (this.me.hp <= this.me.full * (this.ways.phrases[1 + this.phrase]?.below ?? -1)) this.turnsRound()
		this.t += DT
		const far = this.ways.reach.blows[this.next] ?? this.ways.reach.usual
		const off = wrap(to - this.me.yaw)
		if (Math.abs(off) < this.ways.faces) {
			if (this.strikes(range, far, to)) return
		} else if (this.t > this.wait + 0.32 && range < far + 0.5) {
			// A foot planted beside a step can prevent the last of the turn: he moves the other one out.
			this.goes(to, {aside: off > 0 ? 1.6 : -1.6, on: -1})
			return
		}
		this.goes(to, {aside: 0, on: this.step(range, far)})
	}

	private strikes(range: number, far: number, to: number) {
		// Where he cannot take another step he reaches across with the longer push.
		const stands = exactHypot(this.me.velocity.x, this.me.velocity.z) < 0.8
		const push = this.ways.across
		const reach = this.ways.reach.blows[push.blow] ?? this.ways.reach.usual
		const across = range > far && range <= reach && this.t > this.wait + push.after && stands
		if (this.t <= this.wait || (range > far && !across) || !this.isFree()) return false
		const free = Array.findFirst([across ? push.blow : this.next, ...this.ways.close], name =>
			this.me.blade.hasRoomFor(name)
		)
		if (Option.isNone(free) && this.t < this.wait + 0.86) this.goes(to, {aside: this.side, on: -1.6})
		else this.attack(Option.getOrElse(free, Function.constant(this.ways.close[1])))
		return true
	}

	// So much of his life is gone: he turns to the next phrase.
	private turnsRound() {
		this.phrase = Number.increment(this.phrase)
		this.beat = 0
		this.wait = this.ways.waits.phrase
		this.t = 0
		this.table.chronicle.say('turn', this.me)
	}

	private isFree() {
		return this.turn() && this.me.clear(this.ways.taller) && !this.me.foe.act.def.lying
	}

	private step(range: number, far: number) {
		if (!this.me.clear(this.ways.taller)) return this.ways.pace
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
		this.phrase = tape.num(this.phrase)
	}
}
