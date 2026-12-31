// The enemy walks round a wall, climbs or drops once, or waits in sight below.
// A search can be recreated from its endpoints and failed corners after rewinding.
import {Array, Function, Number, Option} from 'effect'

import type {Chronicle} from './events.ts'
import {exactAtan2, exactExp, exactHypot} from './exact.ts'
import type {Fighter} from './fighter.ts'
import type {Handling} from './handling.ts'
import {f64, larger, smaller, wrap} from './math.ts'
import type {Dice} from './mind.ts'
import {Search} from './search.ts'
import type {Tape} from './tape.ts'
import {straight} from './terrain.ts'
import {Vec} from './vector.ts'
import {HZ} from './wire.ts'

const HOME = 12
const DT = 1 / HZ
const PAIRS = Array.makeBy(16, index => index * 2)
const EMPTY = Array.makeBy(32, Function.constant(1e6))

export class Approach {
	readonly post = new Vec(1e6, 0, 1e6)
	readonly me: Fighter
	private readonly dice: Dice
	private readonly chronicle: Chronicle
	// Metres a second at which it comes round to him.
	private readonly pace: number
	private readonly home = new Vec()
	private readonly from = new Vec()
	private readonly to = new Vec(1e6, 1e6, 1e6)
	private readonly tried = new Vec()
	private readonly climbed = new Vec()
	private readonly bars = new Float64Array(EMPTY)
	private readonly road = new Float64Array(24)
	private search = Option.none<Search>()
	private housed = false
	private hp = 100
	private heroHp = 100
	private judgeIn = 0
	private seeks = 0
	private failures = 0
	private tries = 0
	private doubt = 0
	private direct = true
	can = true
	private legs = 0
	private leg = 0
	private best = 1e9
	private goal = 0
	private idle = 0
	private said = 0
	private climbedAt = -1e9
	private climbedHp = 0
	private stalls = 0

	constructor(me: Fighter, dice: Dice, chronicle: Chronicle, pace: number) {
		this.pace = pace
		this.me = me
		this.dice = dice
		this.chronicle = chronicle
	}

	get following() {
		return !this.direct && !this.me.act.on && this.me.alt <= 0
	}
	private get x() {
		return f64(this.road, this.leg * 4)
	}
	private get z() {
		return f64(this.road, Number.increment(this.leg * 4))
	}
	private get y() {
		return f64(this.road, this.leg * 4 + 2)
	}
	private get kind() {
		return f64(this.road, this.leg * 4 + 3)
	}
	private get near() {
		return exactHypot(this.x - this.me.place.x, this.z - this.me.place.z)
	}

	private judge(allies: () => readonly Approach[]) {
		if (this.me.leaps !== 0 || this.me.act.name === 'clamber') return
		if (this.seeks > 0) {
			const search = Option.getOrElse(this.search, () => new Search(this.me.land, this.from, this.to, this.bars))
			this.search = Option.some(search)
			search.run(70)
			this.seeks -= DT
			if (this.seeks > 0) return
			this.seeks = 0
			this.search = Option.none()
			const others = Array.flatMap(allies(), ally => (!ally.can && ally.post.x < 1e5 ? [ally.post] : []))
			this.accept(
				search.result(this.road, others, this.idle > HOME ? Option.some(this.home) : Option.none(), this.tries)
			)
			return
		}
		this.choose()
	}
	private inReach(hero: Fighter, d: number) {
		if (Math.abs(hero.place.y - this.me.place.y) >= 1) return false
		return (
			d < 1.8 ||
			(d < 2.7 && this.me.clear()) ||
			(d < 24 && straight(this.me.land, this.me.place, hero.place, this.bars))
		)
	}
	private choose() {
		this.judgeIn -= DT
		if (this.judgeIn > 0) return
		const hero: Fighter = this.me.foe
		if (hero.alt > 0.6 || this.me.alt > 0) {
			this.judgeIn = 0.1
			return
		}
		this.judgeIn = 0.5
		const d = this.me.range
		if (this.inReach(hero, d)) {
			this.can = true
			this.direct = true
			this.doubt = 0
			this.legs = 0
			return
		}
		if (d > 26) {
			this.can = false
			this.direct = false
			this.legs = 0
			return
		}
		if (
			exactHypot(hero.place.x - this.to.x, hero.place.z - this.to.z) < 0.8 &&
			Math.abs(hero.place.y - this.to.y) < 0.4 &&
			!(this.idle > HOME && this.idle < Number.increment(HOME)) &&
			this.me.lost === 0 &&
			!(this.can && this.direct) &&
			(this.can ? this.leg < this.legs : this.doubt > 1)
		) {
			return
		}
		this.me.lost = 0
		this.from.set(this.me.place)
		this.to.set(hero.place)
		this.seeks = 0.3
	}

	private accept(n: number) {
		this.direct = false
		this.legs = 0
		this.leg = 0
		if (n <= 0 && this.tries >= 10) {
			this.can = false
			this.post.set(this.me.place)
			return
		}
		if (n > 0) {
			this.can = true
			this.doubt = 0
			this.legs = n
		} else {
			this.doubt += 1
			if (this.doubt <= 1 && this.can) return
			if (this.can) this.said = larger(this.said, 4.5)
			this.can = false
			this.legs = -n
			const i = Number.decrement(larger(1, -n)) * 4
			if (n === 0) this.post.set(this.me.place)
			else this.post.put(f64(this.road, i), 0, f64(this.road, Number.increment(i)))
		}
		while (this.leg < Number.decrement(this.legs) && this.kind === 0 && this.near < 0.6) this.leg += 1
	}

	private fail(x: number, z: number) {
		this.tries += 1
		this.me.leaps = 0
		const i = (this.failures % 16) * 2
		this.bars[i] = x
		this.bars[Number.increment(i)] = z
		this.failures += 1
		this.stalls = 0
		this.legs = 0
		this.leg = 0
		this.me.lost = 1
		this.to.x = 1e6
		this.search = Option.none()
	}

	private get wedged() {
		const at: Vec = this.me.place
		if (!this.me.contact.roomy(at.x, at.z, 0)) return true
		return Array.some(this.me.contact.touches, a =>
			Array.some(this.me.contact.touches, b => a.x * b.x + a.z * b.z < -0.6)
		)
	}

	private stuck(x: number, z: number) {
		const at: Vec = this.me.place
		const tried = Array.some(
			PAIRS,
			i => exactHypot(f64(this.bars, i) - at.x, f64(this.bars, Number.increment(i)) - at.z) < 0.5
		)
		if (!this.can || tried || !this.wedged) {
			this.fail(x, z)
			return
		}
		const target = [this.x, this.z, this.y, 1]
		this.fail(at.x, at.z)
		this.road.set(target)
		this.legs = 1
		this.scale(0.9)
	}

	private scale(up: number) {
		this.me.leaps = 1
		this.me.ledge = this.y
		const climb: Handling['climb'] = this.me.feel.climb
		const fall: Handling['fall'] = this.me.feel.fall
		if (up > climb.highest) {
			this.me.start('clamber', {reach: up + 0.1})
			return
		}
		const speed = Math.sqrt(2 * fall.gravity * (up + 0.14))
		const d = this.near
		const v = smaller(this.me.feel.jump.least, (d === 0 ? 1 : d) / (speed / fall.gravity + 0.08))
		this.me.alt = 0.001
		this.me.vy = speed
		this.me.velocity.x = ((this.x - this.me.place.x) / (d === 0 ? 1 : d)) * v
		this.me.velocity.z = ((this.z - this.me.place.z) / (d === 0 ? 1 : d)) * v
		this.me.start('leap')
		this.me.tell('jump', this.me.place, 1)
	}

	private follow(speed: number) {
		if (this.leg >= this.legs) {
			this.me.faceTo(this.me.toward)
			return false
		}
		const d = this.near
		const goal = this.x * 512 + this.z
		if (this.goal !== goal || d < this.best - 0.04) {
			this.best = this.goal === goal ? d : 1e9
			if (this.goal !== goal || this.kind === 0) this.stalls = 0
			this.goal = goal
		}
		const up = this.y - this.me.place.y
		if (this.kind !== 0 && d < 0.4 && Math.abs(up) < 0.4) {
			this.leg += 1
			return true
		}
		const x = (this.x - this.me.place.x) / (d === 0 ? 1 : d)
		const z = (this.z - this.me.place.z) / (d === 0 ? 1 : d)
		return this.move(speed, d, up, x, z)
	}
	private move(speed: number, d: number, up: number, x: number, z: number) {
		if (this.kind === 0) {
			if (d < 0.35) {
				this.leg += 1
				this.stalls = 0
				return true
			}
			const v = this.leg === Number.decrement(this.legs) ? smaller(speed, 0.5 + d * 2) : speed
			this.me.want.put(x * v, 0, z * v)
			this.me.faces = false
			this.stalls += DT
			if (this.stalls > 0.9) this.stuck(this.me.place.x + x * smaller(d, 0.6), this.me.place.z + z * smaller(d, 0.6))
			return true
		}
		return this.cross(speed, up, x, z)
	}
	private cross(speed: number, up: number, x: number, z: number) {
		if (this.kind === 2) {
			this.me.leaps = 2
			this.me.want.put(x * 3, 0, z * 3)
			this.me.faces = false
			this.stalls += DT
			if (this.stalls > 1.6 || (this.stalls > 0.8 && this.wedged)) this.stuck(this.x, this.z)
			return true
		}
		this.me.faceTo(exactAtan2(this.x - this.me.place.x, this.z - this.me.place.z))
		if (this.me.contact.room(this.me.place, x, z, 0.6) > 0.05 && this.stalls < 0.8) {
			this.me.want.put(x * smaller(speed, 2.2), 0, z * smaller(speed, 2.2))
			this.stalls += DT
			return true
		}
		this.stalls += DT
		if (this.stalls > 2.5) this.fail(this.x, this.z)
		else if (Math.abs(wrap(this.me.face - this.me.yaw)) < 0.3) this.scale(up)
		return true
	}

	private over() {
		this.stalls += DT
		const x = this.x - this.me.place.x
		const z = this.z - this.me.place.z
		const d = this.near === 0 ? 1 : this.near
		const held = this.me.act.name === 'clamber' && this.y - this.me.place.y - this.me.alt > 0.35
		const v = this.kind === 1 && this.me.place.y < this.y - 0.3 ? 3.4 : smaller(3.4, d * 6)
		this.me.want.put((x / d) * (held ? 0.4 : v), 0, (z / d) * (held ? 0.4 : v))
		if (d < 0.3) this.me.faces = false
		else this.me.faceTo(exactAtan2(x, z))
	}

	private landed() {
		this.me.leaps = 0
		this.stalls = 0
		if (Math.abs(this.y - this.me.place.y) >= 0.5) {
			this.fail(this.x, this.z)
			return
		}
		if (this.kind === 1) {
			this.climbed.put(this.x, this.me.place.y, this.z)
			this.climbedAt = this.me.time
			this.climbedHp = this.me.hp
		} else {
			this.climbedAt = -1e9
		}
		this.leg += 1
		if (this.leg >= this.legs) this.judgeIn = 0
	}

	private recover() {
		if (
			!this.me.act.on &&
			this.me.alt <= 0 &&
			(this.me.leaps === 1 || (this.me.leaps === 2 && this.y - this.me.place.y > -0.4))
		) {
			this.landed()
		}
		if (this.me.lost > 1) {
			this.me.lost = 1
			this.me.leaps = 0
			if (this.leg < this.legs) this.fail(this.x, this.z)
		}
		this.slipped()
	}
	private slipped() {
		if (
			this.me.time - this.climbedAt < 5 &&
			this.me.place.y < this.climbed.y - 0.5 &&
			this.me.alt <= 0 &&
			!this.me.act.on
		) {
			this.climbedAt = -1e9
			if (this.me.hp === this.climbedHp) this.fail(this.climbed.x, this.climbed.z)
		}
		const at: Vec = this.me.foe.place
		if (this.tries > 0 && exactHypot(at.x - this.tried.x, at.z - this.tried.z) > 1.5) this.tries = 0
		if (this.tries === 0) this.tried.set(at)
		const waits = !this.can && this.leg >= this.legs ? 1 : 0
		this.me.low += (waits - this.me.low) * (1 - exactExp(-DT * 4))
	}

	private rest() {
		if (this.idle > HOME && this.me.hp < this.me.full) {
			this.me.hp = smaller(this.me.full, this.me.hp + this.me.full * 0.04 * DT)
			this.hp = this.me.hp
		}
	}

	watch(allies: () => readonly Approach[], under: () => boolean) {
		if (!this.housed) {
			this.housed = true
			this.home.set(this.me.place)
			this.judgeIn = this.dice.roll() * 0.3
		}
		if (this.me.hp < this.hp - 0.01 || this.me.foe.hp < this.heroHp - 0.01) this.idle = 0
		this.hp = this.me.hp
		this.heroHp = this.me.foe.hp
		this.said += DT
		this.judge(allies)
		if (under()) return true
		if (this.me.act.name === 'clamber' || (this.me.act.name === 'leap' && this.me.leaps !== 0)) {
			this.over()
			return true
		}
		this.recover()
		if (this.me.alt > 0) return !this.me.act.on || this.me.act.name === 'leap'
		return this.below(allies)
	}
	private below(allies: () => readonly Approach[]) {
		if (this.me.act.name === 'beckon') {
			if (this.can) {
				this.me.stop()
				return false
			}
			this.me.faceTo(this.me.toward)
			if (this.me.act.t >= this.me.act.def.touch && !this.me.act.told) {
				this.me.act.told = true
				this.chronicle.say('beckon', this.me, {at: this.me.blade.tip})
			}
			this.rest()
			return true
		}
		if (this.me.act.on) return !this.can && this.me.act.def.power === 0
		if (this.can && this.direct) {
			if (this.me.foe.alt <= 1.6 || this.me.foe.place.y + this.me.foe.alt <= this.me.place.y + 1.6) return false
			this.me.faceTo(this.me.toward)
			return true
		}
		if (this.can) {
			this.idle = 0
			this.follow(this.pace)
			return true
		}
		this.wait(allies)
		return true
	}

	private wait(allies: () => readonly Approach[]) {
		this.idle += DT
		const walking = this.follow(this.idle > HOME ? 1.4 : 1.9) && this.leg < this.legs
		this.rest()
		if (walking) return
		this.me.faceTo(this.me.toward)
		if (
			this.said <= 6 ||
			Math.abs(wrap(this.me.face - this.me.yaw)) >= 0.4 ||
			Array.some(allies(), other => other.me.slot < this.me.slot && !other.can)
		) {
			return
		}
		if (this.dice.roll() < DT * 0.6) {
			this.said = 0
			this.me.start('beckon')
		}
	}

	keep(tape: Tape) {
		if (tape.loads) this.search = Option.none()
		tape.nums(this.bars)
		tape.nums(this.road)
		tape.vec(this.home)
		tape.vec(this.from)
		tape.vec(this.to)
		tape.vec(this.tried)
		tape.vec(this.climbed)
		tape.vec(this.post)
		this.housed = tape.flag({on: this.housed})
		this.direct = tape.flag({on: this.direct})
		this.can = tape.flag({on: this.can})
		this.hp = tape.num(this.hp)
		this.heroHp = tape.num(this.heroHp)
		this.judgeIn = tape.num(this.judgeIn)
		this.seeks = tape.num(this.seeks)
		this.failures = tape.num(this.failures)
		this.tries = tape.num(this.tries)
		this.doubt = tape.num(this.doubt)
		this.legs = tape.num(this.legs)
		this.leg = tape.num(this.leg)
		this.best = tape.num(this.best)
		this.goal = tape.num(this.goal)
		this.idle = tape.num(this.idle)
		this.said = tape.num(this.said)
		this.climbedAt = tape.num(this.climbedAt)
		this.climbedHp = tape.num(this.climbedHp)
		this.stalls = tape.num(this.stalls)
	}
}
