// The arm is planted before a turn; the animal changes angle between blows, never in the air.
import {Array, Number, Option, Predicate} from 'effect'

import {exactAtan2, exactCos, exactHypot, exactSin} from './exact.ts'
import {isFront, keeperContact, keeperStep} from './keeper-strikes.ts'
import type {SpawnPoint} from './land.ts'
import {clamp, wrap} from './math.ts'
import {Mind} from './mind.ts'
import type {Ways} from './mind.ts'
import type {Tape} from './tape.ts'
import {Vec} from './vector.ts'
import {DT} from './wire.ts'

// How long the animal follows the wide path behind a fin before cutting in.
const HUNT = 6.5

export type KeeperWays<Move extends string> = Ways & {
	readonly first: Array.NonEmptyReadonlyArray<Move>
	readonly hunt: number
	readonly reach: Readonly<Record<Move, number>>
	readonly second: Array.NonEmptyReadonlyArray<Move>
	readonly waits: number
}

export class KeeperMind<Move extends string> extends Mind<KeeperWays<Move>, Move> {
	private beat = 0
	private readonly rim = new Vec()
	private readonly rock = new Vec()
	private readonly ray = new Vec()
	private seenFor = 0
	private split = false

	private attack(move: Move) {
		this.beat = Number.increment(this.beat)
		this.me.finStep = 0
		this.seenFor = 0
		this.side *= -1
		this.strike(move)
		this.me.faceTo(this.me.toward)
		this.me.act.reach = keeperStep(this.me.act.def, this.me.range)
		this.me.act.contact = keeperContact(this.me.act.def, this.me.range)
		this.t = 0
		this.wait = this.ways.waits
		this.commit()
	}

	protected override think() {
		if (this.me.foe.dead) return
		const act = this.me.act
		if (!act.on) {
			this.engage()
			return
		}
		if (isFront(act.def)) act.contact = keeperContact(act.def, this.me.range)
		if (act.def.power <= 0 || act.t >= act.def.track || isFront(act.def)) return
		this.me.faceTo(this.me.toward)
		if (act.t < act.def.lunge.from) this.me.act.reach = keeperStep(act.def, this.me.range)
	}

	protected engage() {
		this.me.faceTo(this.to)
		this.t += DT
		const next = this.nextMove()
		const far = this.ways.reach[next]
		if (next === 'crossing' && this.roundFin()) return
		const clear = this.visible()
		if (this.reposition({clear})) return
		this.seenFor = clear ? this.seenFor + DT : 0
		if (this.ready(next, far)) {
			this.attack(next)
			return
		}
		const pace = clear ? clamp((this.range - far + 1.2) * 3, 0, this.ways.pace) : this.ways.pace
		const aside = this.t < this.wait * 0.72 ? this.ways.hunt * this.side : 0
		this.walks(pace, aside)
	}

	private nextMove() {
		if (this.split !== this.me.secondHalf) {
			this.split = this.me.secondHalf
			this.me.finStep = 0
			this.beat = 0
			if (this.split) this.table.chronicle.say('turn', this.me)
		}
		const pattern = this.split ? this.ways.second : this.ways.first
		return pattern[this.beat % pattern.length] ?? pattern[0]
	}

	// Commit mid-stride. Waiting for a standstill or a perfect bearing
	// leaves a circling opponent safe at either edge of its reach.
	private ready(next: string, far: number) {
		return (
			this.seenFor > (next === 'crossing' ? 0.32 : 0.15) &&
			this.range <= far &&
			this.t >= this.wait &&
			Math.abs(wrap(this.to - this.me.yaw)) < 0.52 &&
			this.mayStrike(1.5)
		)
	}

	// Room behind him helps him see but cannot keep us circling forever.
	// A clear view of both shoulders is always required.
	private reposition(view: {readonly clear: boolean}) {
		if (!view.clear) return this.t > HUNT && this.flank()
		if (this.t >= 8.5 || !this.cornered()) return false
		this.circle()
		return true
	}

	// Hold one bearing past the corners. A runner can match our turn for ever,
	// so after a full lap without a clear shot, come back to meet them.
	private flank() {
		const arena = Option.getOrUndefined(this.table.arena(this.me.slot))
		if (Predicate.isUndefined(arena) || !Array.isReadonlyArrayNonEmpty(arena.fins)) return false
		const fin = this.nearest(arena.fins)
		const dx = fin.x - this.me.place.x
		const dz = fin.z - this.me.place.z
		const radius = exactHypot(dx, dz)
		if (radius > 7) return false
		this.seenFor = 0
		const side = (this.t - HUNT) % 11 < 5.5 ? this.side : -this.side
		this.me.local(this.me.want, this.ways.pace * side, clamp((radius - 5.1) * 3, -4, 4), exactAtan2(dx, dz))
		return true
	}

	// Close the circle when the wide route keeps meeting the same stone.
	private circle() {
		this.seenFor = 0
		const radius = this.t < 4 ? 3 : 1.8
		const speed = this.t < 4 ? this.ways.hunt + 1.7 : 2.4
		this.walks(clamp((this.range - radius) * 3, -3, 3), this.side * speed)
	}

	// Give him room to see the attack, even after landing beside a pillar.
	// If he stays pressed to it, look for a narrower way out over one shoulder.
	private cornered() {
		const hero = this.me.foe
		const head: Vec = hero.rig.head.at
		const dx = exactSin(this.to)
		const dz = exactCos(this.to)
		const width = clamp(7.5 - this.t, 0, 1.4)
		for (const side of [-width, 0, width]) {
			this.ray.put(head.x + 3.4 * dx + side * dz, head.y + 1.3, head.z + 3.4 * dz - side * dx)
			if (!hero.contact.clear(head, this.ray)) return true
		}
		return false
	}

	// Both sides of the chest must clear the stone before the warning starts.
	private visible() {
		const hero = this.me.foe
		if (!this.me.clear()) return false
		const axis: number = this.me.toward
		const chest: Vec = this.me.rig.chest.at
		// A nose peeking out is not an exit. Leave room on both sides for the fan.
		const width = this.me.finStep > 0 && this.t < 7.5 ? 1.12 : 0.52
		for (const sign of [-1, 1]) {
			this.ray.put(chest.x + sign * width * exactCos(axis), chest.y, chest.z - sign * width * exactSin(axis))
			if (
				!this.me.contact.clear(hero.rig.chest.at, this.ray) ||
				!hero.contact.clear(hero.rig.head.at, this.ray) ||
				Option.exists(this.me.land.country, c => !c.map.clears(hero.rig.chest.at, this.ray, 0))
			) {
				return false
			}
		}
		return true
	}

	// Stalk to the near edge, cross behind the fin, and emerge on its other side.
	// Once started, these waypoints belong to this hunt even if the quarry moves.
	private roundFin() {
		if (this.me.finStep === 0) {
			const arena = Option.getOrUndefined(this.table.arena(this.me.slot))
			if (Predicate.isUndefined(arena) || !Array.isReadonlyArrayNonEmpty(arena.fins)) return false
			this.choose(this.nearest(arena.fins))
		}
		if (this.me.finStep > 5 || this.t > HUNT) return false
		const angle = this.side * (this.me.finStep - 3) * Math.PI * 0.31
		const sin = exactSin(angle)
		const cos = exactCos(angle)
		const dx = this.rock.x + cos * this.rim.x + sin * this.rim.z - this.me.place.x
		const dz = this.rock.z + cos * this.rim.z - sin * this.rim.x - this.me.place.z
		if (exactHypot(dx, dz) < 1.4) this.me.finStep = Number.increment(this.me.finStep)
		this.me.faceTo(exactAtan2(dx, dz))
		this.me.want
			.put(dx, 0, dz)
			.unit()
			.scale(this.ways.pace * 1.35)
		this.detour.bend(this.me, DT)
		return true
	}

	private nearest(fins: Array.NonEmptyReadonlyArray<SpawnPoint>) {
		const from = this.me.place
		function distance(point: SpawnPoint) {
			return exactHypot(point.x - from.x, point.z - from.z)
		}
		return Array.reduce(fins, fins[0], (a, b) => (distance(a) < distance(b) ? a : b))
	}

	private choose(fin: SpawnPoint) {
		this.rock.put(fin.x, fin.y, fin.z)
		this.rim.difference(this.rock, this.me.foe.place)
		this.rim.y = 0
		this.rim.unit().scale(5.1)
		this.me.finStep = 1
	}

	override keep(tape: Tape) {
		this.rock.keep(tape)
		this.rim.keep(tape)
		this.me.finStep = tape.num(this.me.finStep)
		this.seenFor = tape.num(this.seenFor)
		super.keep(tape)
		this.beat = tape.num(this.beat)
		this.split = tape.flag({on: this.split})
	}
}
