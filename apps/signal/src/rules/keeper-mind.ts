// The arm is planted before a turn; the animal changes angle between blows, never in the air.
import {Number} from 'effect'

import {exactCos, exactSin} from './exact.ts'
import {keeperContact, keeperStep} from './keeper-strikes.ts'
import {smaller, wrap} from './math.ts'
import {DT, Mind} from './mind.ts'
import type {Order, Ways} from './mind.ts'
import type {Tape} from './tape.ts'

type Pattern = readonly [string, ...string[]]
type KeeperWays = Ways & {
	readonly below: number
	readonly first: Pattern
	readonly hunt: number
	readonly reach: Readonly<Record<string, number>>
	readonly second: Pattern
	readonly waits: number
}

export class KeeperMind extends Mind<KeeperWays> {
	private beat = 0
	private split = false

	protected carryOut(order: Order) {
		this.attack(order.move)
	}

	private attack(move: string) {
		this.beat = Number.increment(this.beat)
		this.me.strike(move)
		this.me.faceTo(this.me.toward)
		this.me.act.reaches(keeperStep(this.me.act.def, this.me.range))
		this.me.act.arrivesAt(keeperContact(this.me.act.def, this.me.range))
		this.t = 0
		this.wait = this.ways.waits
		this.commit(move, this.table.chronicle.tick, 1)
	}

	protected override think() {
		this.me.want.put(0, 0, 0)
		if (this.me.foe.dead || this.me.act.on) return
		this.engage(this.me.range, this.me.toward)
	}

	protected engage(range: number, to: number) {
		this.me.faceTo(to)
		this.t += DT
		if (!this.split && this.me.hp < this.me.full * this.ways.below) {
			this.split = true
			this.beat = 0
			this.table.chronicle.say('turn', this.me)
		}
		const pattern = this.split ? this.ways.second : this.ways.first
		const next = pattern[this.beat % pattern.length] ?? pattern[0]
		const far = this.ways.reach[next] ?? 3
		const clear = this.me.clear(1)
		if (
			clear &&
			range <= far &&
			this.t >= this.wait &&
			Math.abs(wrap(to - this.me.yaw)) < 0.15 &&
			this.mayStrike(1.5)
		) {
			this.attack(next)
			return
		}
		const pace = clear ? smaller(this.ways.pace, (range - far + 0.38) * 3) : this.ways.pace
		const aside = this.t < this.wait ? this.ways.hunt * this.side : 0
		const s = exactSin(to)
		const c = exactCos(to)
		this.me.want.put(s * pace + c * aside, 0, c * pace - s * aside)
		this.detour.bend(this.me, DT)
	}

	override keep(tape: Tape) {
		super.keep(tape)
		this.beat = tape.num(this.beat)
		this.split = tape.flag({on: this.split})
	}
}
