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
import {terrain} from './terrain.ts'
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
	private readonly way = new Vec()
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
		return !this.direct && this.stands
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
	private get up() {
		return this.y - this.me.place.y
	}
	private get course() {
		return exactAtan2(this.x - this.me.place.x, this.z - this.me.place.z)
	}
	// On the ground and free to go.
	private get stands() {
		return !this.me.act.on && this.me.alt <= 0
	}

	// Which way the next corner is, and how far.
	private look() {
		const d = this.near
		const safe = d === 0 ? 1 : d
		this.way.put((this.x - this.me.place.x) / safe, 0, (this.z - this.me.place.z) / safe)
		return d
	}

	private judge(allies: () => readonly Approach[]) {
		if (this.me.leaps !== 0 || this.me.act.name === 'clamber') return
		if (this.seeks > 0) {
			const search = Option.getOrElse(this.search, () => new Search(this.me, this.from, this.to, this.bars))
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
		if (d < 1.8 || (d < 2.7 && this.me.clear())) return true
		const grid = terrain(this.me.land, this.me.feel.ground)
		return d < 24 && grid.straight(this.me.place, hero.place, this.bars, {from: 0.4, to: 0.9})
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
		const reaches = this.inReach(hero, d)
		if (reaches || d > 26) {
			this.can = reaches
			this.direct = reaches
			this.legs = 0
			if (reaches) this.doubt = 0
		} else if (!this.leads(hero.place)) {
			this.me.lost = 0
			this.from.set(this.me.place)
			this.to.set(hero.place)
			this.seeks = 0.3
		}
	}
	// What was found when he stood about there is still good.
	private leads(to: Vec) {
		if (this.me.lost !== 0 || (this.can && this.direct)) return false
		if (this.idle > HOME && this.idle < Number.increment(HOME)) return false
		if (this.can ? this.leg >= this.legs : this.doubt <= 1) return false
		return exactHypot(to.x - this.to.x, to.z - this.to.z) < 0.8 && Math.abs(to.y - this.to.y) < 0.4
	}

	// So many corners to him, or less than nothing: to where it waits for him.
	private accept(n: number) {
		this.direct = false
		this.legs = 0
		this.leg = 0
		if (n > 0) {
			this.can = true
			this.doubt = 0
			this.legs = n
		} else {
			this.settleFor(-n)
		}
		while (this.leg < Number.decrement(this.legs) && this.kind === 0 && this.near < 0.6) this.leg += 1
	}
	private settleFor(n: number) {
		if (this.tries < 10) {
			this.doubt += 1
			if (this.doubt <= 1 && this.can) return
			if (this.can) this.said = larger(this.said, 4.5)
			this.legs = n
		}
		this.can = false
		const last = Number.decrement(this.legs) * 4
		if (this.legs === 0) this.post.set(this.me.place)
		else this.post.put(f64(this.road, last), 0, f64(this.road, Number.increment(last)))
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
		const v = smaller(this.me.feel.jump.least, this.look() / (speed / fall.gravity + 0.08))
		this.me.alt = 0.001
		this.me.vy = speed
		this.me.velocity.x = this.way.x * v
		this.me.velocity.z = this.way.z * v
		this.me.start('leap')
		this.me.tell('jump', this.me.place, 1)
	}

	private follow(speed: number) {
		if (this.leg >= this.legs) {
			this.me.faceTo(this.me.toward)
			return
		}
		const d = this.look()
		this.gains(d)
		if (this.kind === 0) this.walk(speed, d)
		else if (d < 0.4 && Math.abs(this.up) < 0.4) this.leg += 1
		else if (this.kind === 2) this.dropOff()
		else this.climbTo(speed)
	}
	// As long as he comes nearer he is not stuck.
	private gains(d: number) {
		const goal = this.x * 512 + this.z
		if (this.goal !== goal) {
			this.goal = goal
			this.best = 1e9
			this.stalls = 0
		} else if (d < this.best - 0.04) {
			this.best = d
			if (this.kind === 0) this.stalls = 0
		}
	}
	private walk(speed: number, d: number) {
		if (d < 0.35) {
			this.leg += 1
			this.stalls = 0
			return
		}
		this.go(this.leg === Number.decrement(this.legs) ? smaller(speed, 0.5 + d * 2) : speed)
		this.me.faces = false
		const by = smaller(d, 0.6)
		if (this.stalls > 0.9) this.stuck(this.me.place.x + this.way.x * by, this.me.place.z + this.way.z * by)
	}
	private go(speed: number) {
		this.me.want.put(this.way.x * speed, 0, this.way.z * speed)
		this.stalls += DT
	}
	private dropOff() {
		this.me.leaps = 2
		this.go(3)
		this.me.faces = false
		if (this.stalls > 1.6 || (this.stalls > 0.8 && this.wedged)) this.stuck(this.x, this.z)
	}
	private climbTo(speed: number) {
		this.me.faceTo(this.course)
		if (this.stalls < 0.8 && this.me.contact.room(this.me.place, this.way.x, this.way.z, 0.6) > 0.05) {
			this.go(smaller(speed, 2.2))
			return
		}
		this.stalls += DT
		if (this.stalls > 2.5) this.fail(this.x, this.z)
		else if (Math.abs(wrap(this.me.face - this.me.yaw)) < 0.3) this.scale(this.up)
	}

	// In the air, or up a wall.
	private over() {
		const d = this.look()
		const held = this.me.act.name === 'clamber' && this.up - this.me.alt > 0.35
		const v = this.kind === 1 && this.up > 0.3 ? 3.4 : smaller(3.4, d * 6)
		this.go(held ? 0.4 : v)
		if (d < 0.3) this.me.faces = false
		else this.me.faceTo(this.course)
	}

	private landed() {
		this.me.leaps = 0
		this.stalls = 0
		if (Math.abs(this.up) >= 0.5) {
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
		if (this.stands && (this.me.leaps === 1 || (this.me.leaps === 2 && this.up > -0.4))) this.landed()
		if (this.me.lost > 1) {
			this.me.lost = 1
			this.me.leaps = 0
			if (this.leg < this.legs) this.fail(this.x, this.z)
		}
		this.slipped()
		this.hopes()
	}
	// He went elsewhere: worth another try.
	private hopes() {
		const at: Vec = this.me.foe.place
		if (exactHypot(at.x - this.tried.x, at.z - this.tried.z) > 1.5) this.tries = 0
		if (this.tries === 0) this.tried.set(at)
		const waits = !this.can && this.leg >= this.legs ? 1 : 0
		this.me.low += (waits - this.me.low) * (1 - exactExp(-DT * 4))
	}
	// Down again from where it just climbed, and not by a blow: it does not hold there.
	private slipped() {
		if (this.me.time - this.climbedAt >= 5 || this.me.place.y >= this.climbed.y - 0.5 || !this.stands) return
		this.climbedAt = -1e9
		if (this.me.hp === this.climbedHp) this.fail(this.climbed.x, this.climbed.z)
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
		if (this.me.act.name === 'beckon') return this.beckons()
		if (this.me.act.on) return !this.can && this.me.act.def.power === 0
		if (this.can && this.direct) return this.looksUp()
		if (this.can) {
			this.idle = 0
			this.follow(this.pace)
		} else {
			this.wait(allies)
		}
		return true
	}
	private beckons() {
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
	// He is in the air above it.
	private looksUp() {
		const foe: Fighter = this.me.foe
		if (foe.alt <= 1.6 || foe.place.y + foe.alt <= this.me.place.y + 1.6) return false
		this.me.faceTo(this.me.toward)
		return true
	}

	private wait(allies: () => readonly Approach[]) {
		this.idle += DT
		this.follow(this.idle > HOME ? 1.4 : 1.9)
		this.rest()
		if (this.leg < this.legs) return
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
