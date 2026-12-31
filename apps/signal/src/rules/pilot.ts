// What a thumb asks of the hero: words in, a press kept until it can be done, what may be broken off into what.
import {Array, Number, Option, String} from 'effect'

import type {Act} from './act.ts'
import {exactAtan2, exactHypot} from './exact.ts'
import type {Fighter} from './fighter.ts'
import type {Handling} from './handling.ts'
import {clamp, larger, lerp, smaller, smooth, wrap} from './math.ts'
import {ROPE} from './passage.ts'
import type {Tape} from './tape.ts'
import {ActorInput, HZ, Word} from './wire.ts'

// Before anything he ever did.
const LONG_AGO = -1e9
const MS = 1000 / HZ

type Press = {readonly at: number; readonly from: number; readonly way: number}

export class Pilot {
	readonly input = new ActorInput()
	private readonly me: Fighter
	private readonly foes: () => readonly Fighter[]

	private attack: number = Word.None
	private attackAt = 0
	private attackFrom = 0
	private defend: number = Word.None
	private defendUntil = 0
	private regrip = 0
	private way = 0
	// The thumb that parries is still down.
	private up = false
	// The meaning at the instant of the flick survives a change in the warning.
	get jumpHeld() {
		return this.me.holdingJump
	}
	charging = false
	// Until when the next cut has to wait.
	private cutAt = LONG_AGO
	// Only between input and movement in the same tick; the pending press itself is on tape.
	private hauling = false

	constructor(me: Fighter, foes: () => readonly Fighter[]) {
		this.me = me
		this.foes = foes
	}

	// A blow that can be thrown back is on its way to him.
	private get threat() {
		return Array.findFirst(
			this.foes(),
			foe =>
				foe.foe === this.me &&
				!foe.dead &&
				foe.act.def.warn === 'white' &&
				!foe.act.struck &&
				foe.act.t < foe.act.def.touch + 0.08 &&
				foe.range < 4.4
		)
	}

	// A blow is on its way that a dash gets out of.
	private get due() {
		return Array.some(
			this.foes(),
			foe =>
				foe.foe === this.me &&
				!foe.dead &&
				String.isNonEmpty(foe.act.def.warn) &&
				foe.act.t < foe.act.def.bite[1] &&
				foe.act.t > foe.act.def.bite[0] - 0.45 &&
				foe.range < 5
		)
	}

	private get long() {
		return exactHypot(this.input.x, this.input.z)
	}

	private get to() {
		return exactAtan2(this.input.x, this.input.z)
	}

	listen(now: number) {
		if (this.input.word > 0 && !this.me.dead) {
			this.hear(this.input.word, {at: now, from: now - this.input.held, way: this.input.way})
		}
		this.input.done()
	}

	private hear(word: number, press: Press) {
		if (word === Word.Touch) {
			this.me.stir()
		} else if (word === Word.Let) {
			this.me.holdingJump = false
			this.up = false
			if (this.me.act.name === 'parry') this.me.act.let = true
		} else if (word === Word.Charge) {
			this.charging = true
		} else if (word === Word.Hook) {
			this.throw(this.input.who)
		} else if (word === Word.Guard) {
			this.press(Word.Parry, press)
		} else {
			this.press(word === Word.Parry && !Option.isSome(this.threat) ? Word.Jump : word, press)
		}
	}

	private pressDefend(word: number, press: Press) {
		this.defend = word
		const landing = word === Word.Jump && this.me.alt > 0 && this.me.coyote <= 0
		this.defendUntil =
			press.at + (landing ? this.me.feel.press.landing : this.me.feel.press.keeps + MS + this.me.feel.press.defends)
		this.way = press.way
		this.attack = Word.None
		this.me.holdingJump = word === Word.Jump
		this.up = word === Word.Parry
		if (word === Word.Jump && this.me.hook.fixed) {
			this.me.hook.queueLaunch()
			this.defend = Word.None
		}
		// A dash he still waits for ends what he loads when it comes.
		if (word !== Word.Dodge || this.me.pause === 0) this.drop()
	}

	private press(word: number, press: Press) {
		// Too early it is nothing at all: whatever he does goes on.
		if (word === Word.Dodge && this.me.pause * MS > this.me.feel.press.keeps) {
			this.me.denied = this.me.time
			return
		}
		this.me.ready = false
		if (word === Word.Drop) this.me.holdingJump = false
		if (word === Word.Parry || word === Word.Dodge || word === Word.Jump) {
			this.pressDefend(word, press)
		} else if (word === Word.Cut || word === Word.Heavy) {
			if (word === Word.Cut) this.drop()
			this.attack = word
			this.attackAt = press.at
			this.attackFrom = press.from
			this.charging = false
		} else {
			this.drop()
		}
	}

	private throw(who: number) {
		if (!this.me.hook.available || !this.me.hook.reaches(who, ROPE.slack)) return
		this.drop()
		this.attack = Word.None
		this.defend = Word.None
		this.me.airdash = false
		this.me.hook.fire(who)
		if (this.me.hook.closing) this.cutAt = 0
	}

	private drop() {
		this.charging = false
		if (this.me.act.winds && this.me.act.t <= this.me.act.def.hold) this.me.stop()
	}

	// What met nothing is paid for: a cut, a loaded blow, and a dash before an enemy who was not striking.
	private late(act: Act) {
		if (act.name === 'dodge') return this.me.wasted ? this.me.feel.press.lateDash : 0
		if (act.struck) return 0
		if (act.cuts) return this.me.feel.press.lateCut
		return act.name === 'heavy' ? this.me.feel.press.lateHeavy : 0
	}

	private canDefendAir(word: number) {
		// Natural walk-off coyote window allows one takeoff jump without granting double jumps.
		if (word === Word.Jump && this.me.coyote > 0 && this.me.act.name === 'leap') return true
		// Once falling hard, buffer the dodge for touchdown instead of braking in mid-air.
		if (word === Word.Dodge && this.me.vy < -9) return false
		return word === Word.Dodge && !this.me.airdash
	}

	private canDefendGround(word: number) {
		const act: Act = this.me.act
		if (act.name === 'thud' && word === Word.Dodge && this.me.rollBuffered) return true
		if (act.name === 'parry' && word === Word.Parry) return act.t + act.held >= this.me.feel.press.parries
		if (act.struck) return this.me.slow <= 0.03
		const [from, to] = act.def.lock
		// Jumping out of a completed dash lunge never drops past the buffer near a non-attacking locked enemy.
		if (act.def.dash && word === Word.Jump) return act.t >= larger(to, act.def.lunge.to)
		return act.t < from || act.t >= to + (act.cuts ? 0 : this.late(act))
	}

	private canDefend(word: number) {
		if (this.me.dead || (word === Word.Dodge && this.me.pause > 0)) return false
		// A dash gets him off a friend's rope, however he hangs on it.
		if (this.me.hook.towed) return word === Word.Dodge
		if (this.me.hook.fixed) return false
		if (this.me.alt > 0) return this.canDefendAir(word)
		return !this.me.act.on || this.canDefendGround(word)
	}

	private canAttack() {
		if (this.me.dead || this.me.alt > 0) return false
		if (!this.me.act.on) return true
		if (this.me.act.name === 'heavy' && !this.me.act.let) return false
		return this.me.act.t >= this.me.act.def.next + this.late(this.me.act) && this.me.slow <= 0
	}

	private take(now: number) {
		if (now > this.defendUntil) this.defend = Word.None
		if (this.defend !== Word.None && this.canDefend(this.defend)) {
			this.guard(this.defend, now)
			return
		}
		this.me.rollBuffered = this.defend === Word.Dodge && this.me.pause === 0 && this.me.alt > 0
		// Asked for on the rope, a cut comes when he stands.
		if (this.me.act.flies || this.hauling) return
		if (this.attack !== Word.None) {
			if (now - this.attackAt > (this.me.act.cuts ? this.me.feel.press.cut : this.me.feel.press.keeps + MS)) {
				this.attack = Word.None
			} else if (this.strike(now)) {
				return
			}
		}
		if (this.charging && this.me.act.name !== 'heavy' && this.canAttack()) this.load()
	}

	private guard(word: number, now: number) {
		this.defend = Word.None
		this.me.rollBuffered = false
		if (this.me.alt <= 0) this.me.airdash = false
		if (word === Word.Jump) {
			if (this.me.locked) this.me.faceTo(this.me.toward)
			else this.me.faces = false
			this.me.jump(this.input.x, this.input.z)
		} else if (word === Word.Dodge) {
			this.dodge(now)
		} else {
			this.me.start('parry')
			this.me.act.let = !this.up
			this.me.act.wait = Option.isSome(this.threat)
			const free = this.long > 0.1 ? this.to : this.me.yaw
			this.me.faceTo(
				Option.match(this.threat, {
					onNone: () => (this.me.locked ? this.me.toward : free),
					onSome: foe => this.me.wayTo(foe)
				})
			)
		}
	}

	private dodge(now: number) {
		this.drop()
		this.me.airdash = this.me.alt > 0
		this.me.pause = this.me.feel.dash.pause * HZ
		this.me.stood.put(this.me.place.x, this.me.place.y + this.me.alt, this.me.place.z)
		this.me.wasted = this.me.locked && this.me.range < 6 && !this.due
		const slips = this.me.alt <= 0 && now < this.cutAt + this.me.feel.press.slips
		this.me.start('dodge', {as: slips ? 'slip' : 'dodge', dir: wrap(this.way - this.me.yaw)})
		this.me.faceTo(this.me.locked ? this.me.toward : this.me.yaw)
	}

	private strike(now: number) {
		const act: Act = this.me.act
		const held = this.attackAt - this.attackFrom
		const heavy = this.attack === Word.Heavy
		if (heavy && act.winds) {
			this.me.loose(clamp(act.held / 0.9))
		} else if (this.me.alt > 0.25 && !heavy && act.name !== 'fallcut') {
			this.me.strike('fallcut')
		} else if (this.canAttack() && (heavy || now >= this.cutAt)) {
			this.begin(now, held / 1000)
		} else {
			return false
		}
		this.attack = Word.None
		return true
	}

	private begin(now: number, held: number) {
		if (this.attack === Word.Heavy) {
			this.load()
			this.me.loose(0)
			this.me.act.t = smaller(0.16, held * 0.4)
			this.me.chain = 0
			return
		}
		this.me.chain = now - this.me.chainAt < this.me.feel.press.chain ? Number.increment(this.me.chain % 3) : 1
		this.me.strike(`cut${this.me.chain}`, this.me.chain === 1 ? smaller(0.036, held) : 0)
	}

	// A loaded blow belongs to one enemy, chosen at the press: whom he is locked on, else the nearest on any side, unless
	// the stick is held clearly another way. Nobody there: where he looks. After that the stick moves only the feet.
	private load() {
		const other = this.long > 0.5 && Math.abs(wrap(this.me.toward - this.to)) > 1.2
		const near = !this.me.foe.dead && this.me.foe.firm && this.me.range < 6
		this.me.aimed = this.me.locked || (near && !other)
		this.me.strike('heavy')
	}

	// Half the way of the thumb walks, all of it runs, and a while of that with nobody near is a sprint. Locked on somebody
	// he keeps his front to it, whichever way he walks: a little slower sideways and back.
	private pace(asked: number) {
		const run: Handling['run'] = this.me.feel.run
		const long = smaller(1, asked)
		const alone = this.me.foe.dead || this.me.range > run.alone
		const airborneRun = (this.me.act.name === 'leap' || this.me.hook.fixed) && long > 0.93 && alone
		if (long > 0.93 && !this.me.act.on && alone) {
			this.me.sprint = smaller(1.5, this.me.sprint + 1 / HZ)
		} else if (!airborneRun) {
			this.me.sprint = larger(0, this.me.sprint - (1 / HZ) * 5)
		}
		const runs = run.pace + (long - 0.5) * run.paceMore + run.long * smooth(this.me.sprint, 0.3, 0.7)
		const free = long < 0.5 ? run.creep + run.creepMore * long : runs
		if (long < 0.06) return 0
		const most = this.me.act.winds ? run.winds : Infinity
		const off = this.me.locked ? Math.abs(wrap(this.to - this.me.toward)) : 0
		const back = off < 1.9 ? run.aside : run.back
		return smaller(lerp(off < 0.8 ? free : smaller(free, back), run.sprint, smooth(this.me.hurry, 0, 1)), most)
	}

	// He sprints soon and stops soon, and is carried through jumps, dashes and ring grapples.
	private hurry(long: number) {
		const act: Act = this.me.act
		const runs = long > 1.1
		const keeps = act.def.dash || act.name === 'leap' || this.me.hook.fixed
		// A lifted thumb stops moving immediately, but doesn't have to earn sprint all over again.
		this.regrip = runs ? this.me.feel.run.regrips : larger(0, this.regrip - 1 / HZ)
		if (act.on && !keeps) {
			this.me.hurry = 0
			return
		}
		if (long < 0.06 && this.regrip > 0) return
		if (!runs) {
			this.me.hurry = larger(0, this.me.hurry - 1 / (this.me.feel.run.slows * HZ))
		} else if (this.me.alt <= 0 && !act.def.dash) {
			this.me.hurry = smaller(1, this.me.hurry + 1 / (this.me.feel.run.speeds * HZ))
		} else if (this.me.alt <= 0 && act.t > act.def.free - 0.03) {
			this.me.hurry = 1
		}
	}

	settle(now: number) {
		if (this.me.dead) {
			this.me.holdingJump = false
			return
		}
		// Movement released the rope this tick. Consume the original press regardless of
		// time in flight, but never cancel a vault, dodge or hit reaction.
		if (this.hauling && !this.me.hook.closing && (!this.me.act.on || this.me.act.name === 'tug') && this.me.alt === 0) {
			if (this.me.act.name === 'tug') this.me.stop()
			if (this.attack !== Word.None) this.strike(now)
			else if (this.charging) this.load()
		}
	}

	step(now: number) {
		this.hauling = this.me.hook.closing
		if (this.me.dead) {
			this.me.want.put(0, 0, 0)
			this.me.sees = false
			this.me.hurry = 0
		} else {
			this.steer(now)
		}
		if (this.me.act.def.power === 0) this.me.forget()
	}

	private steer(now: number) {
		const long = this.long
		this.me.locked = this.input.lock === this.me.foe.slot && !this.me.foe.dead
		if (this.me.locked && this.me.act.winds) this.me.aimed = true
		this.me.wish = long > 0.1 ? this.to : this.me.yaw
		this.me.rests = long <= 0.1
		this.take(now)
		this.hurry(long)
		const pace = this.pace(long)
		if (long > 0.05) this.me.want.put((this.input.x / long) * pace, 0, (this.input.z / long) * pace)
		else if (this.me.hook.coasts) this.me.want.set(this.me.velocity)
		else this.me.want.put(0, 0, 0)
		this.carryOn(now, long)
		if (!this.me.act.on) {
			// Running he looks where he goes, locked on somebody or not.
			if (this.me.locked && this.me.hurry === 0) this.me.faceTo(this.me.toward)
			else this.me.faces = false
		} else if (this.me.act.early) {
			this.me.aim()
		}
		this.me.sees = this.me.locked
	}

	private carryOn(now: number, long: number) {
		const act: Act = this.me.act
		if (!act.on) return
		if (act.wait) {
			act.wait = Option.isSome(this.threat)
			act.let = !act.wait && (act.let || !this.up)
		}
		const free = act.def.free + (act.cuts ? 0 : this.late(act))
		if (long > 0.1 && act.t >= free && this.me.slow <= 0 && !this.me.dead) this.me.stop()
		if (!act.cuts) return
		this.cutAt = now + (act.def.next + this.late(act) - act.t) * 1000
		this.me.chainAt = now
	}

	// Up again, he has nothing in mind.
	forget() {
		this.charging = false
		this.regrip = 0
		this.me.holdingJump = false
		this.me.rollBuffered = false
		this.up = false
		this.attack = Word.None
		this.defend = Word.None
		this.me.chain = 0
	}

	keep(tape: Tape) {
		this.attack = tape.num(this.attack)
		this.attackAt = tape.num(this.attackAt)
		this.attackFrom = tape.num(this.attackFrom)
		this.charging = tape.flag({on: this.charging})
		this.cutAt = tape.num(this.cutAt)
		this.defend = tape.num(this.defend)
		this.defendUntil = tape.num(this.defendUntil)
		this.regrip = tape.num(this.regrip)
		this.me.holdingJump = tape.flag({on: this.jumpHeld})
		this.up = tape.flag({on: this.up})
		this.way = tape.num(this.way)
		this.input.keep(tape)
	}
}
