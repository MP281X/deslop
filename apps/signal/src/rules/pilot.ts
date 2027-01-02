// What a thumb asks of the hero: words in, a press kept until it can be done, what may be broken off into what.
import {Array, Number, Option, Record, String, Struct, pipe} from 'effect'

import type {Act} from './act.ts'
import {exactAtan2, exactHypot} from './exact.ts'
import type {Fighter} from './fighter.ts'
import type {Handling} from './handling.ts'
import {clamp, larger, lerp, smaller, smooth, wrap} from './math.ts'
import {HERO_MOTIONS} from './motions.ts'
import {ROPE} from './passage.ts'
import type {Tape} from './tape.ts'
import {ActorInput, DT, FRIENDS, HZ, MS, Word, lateOf} from './wire.ts'

// The cuts that follow one another, by name.
const ROW = pipe(
	Record.values(HERO_MOTIONS),
	Array.filter(move => move.chain > 0),
	Array.sortWith(Struct.get('chain'), Number.Order),
	Array.map(Struct.get('name'))
)
// Before anything he ever did.
const LONG_AGO = -1e9

type Press = {readonly at: number; readonly from: number; readonly way: number}

export class Pilot {
	readonly input = new ActorInput()
	private readonly me: Fighter
	private readonly foes: () => readonly Fighter[]

	attack: number = Word.None
	attackAt = 0
	attackFrom = 0
	defend: number = Word.None
	defendUntil = 0
	regrip = 0
	way = 0
	// The thumb that parries is still down.
	up = false
	charging = false
	// Seconds he stands, up to one, and how often he asked for a jump since he left the ground.
	stood = 1
	taps = 0
	// Until when the next cut has to wait.
	cutAt = LONG_AGO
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
				foe.means(this.me, this.me.feel.parry.reach) &&
				foe.act.def.warn === 'white' &&
				!foe.act.struck &&
				foe.act.t < foe.act.def.touch + this.me.feel.parry.past
		)
	}

	// A blow is on its way that a dash gets out of.
	private get due() {
		return Array.some(
			this.foes(),
			foe =>
				foe.means(this.me, this.me.feel.dash.reach) &&
				String.isNonEmpty(foe.act.def.warn) &&
				foe.act.t < foe.act.def.bite[1] &&
				foe.act.t > foe.act.def.bite[0] - this.me.feel.dash.early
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
		if (word === Word.Touch) this.me.stir()
		else if (word === Word.Let) this.letGo()
		else if (word === Word.Charge) this.charging = true
		else if (word === Word.Hook) this.throw(this.input.who)
		else if (word === Word.Bite) this.grabs(this.input.who)
		else if (word === Word.Loose) this.me.hook.letsGo(lateOf(this.input.held))
		else this.press(this.meant(word), press)
	}

	// A flick up parries a blow on its way to him, and is a jump without one.
	private meant(word: number) {
		if (word === Word.Guard) return Word.Parry
		return word === Word.Parry && Option.isNone(this.threat) ? Word.Jump : word
	}

	private letGo() {
		this.me.holdingJump = false
		this.up = false
		if (this.me.act.name === 'parry') this.me.act.let = true
	}

	private pressDefend(word: number, press: Press) {
		this.defend = word
		const landing = word === Word.Jump && this.me.alt > 0 && this.me.coyote <= 0
		const keeps: Handling['press'] = this.me.feel.press
		this.defendUntil = press.at + (landing ? keeps.landing : keeps.keeps + MS + keeps.defends)
		this.way = press.way
		this.attack = Word.None
		this.me.holdingJump = word === Word.Jump
		this.up = word === Word.Parry
		if (landing) this.taps += 1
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
		// Only whom he is locked on. On a friend his page alone knows that.
		if (who >= FRIENDS && who !== this.input.lock) return
		if (!this.me.hook.available || !this.me.hook.reaches(who, ROPE.slack)) return
		this.readies()
		this.me.hook.fire(who)
		if (this.me.hook.closing) this.cutAt = 0
	}

	// At the land itself, where the sign stood.
	private grabs(code: number) {
		if (!this.me.hook.available) return
		Option.map(this.me.hook.finds(code), at => {
			this.readies()
			this.me.hook.bite(at)
		})
	}

	private readies() {
		this.me.hook.keeps()
		this.drop()
		this.attack = Word.None
		this.defend = Word.None
		this.me.airdash = false
	}

	private drop() {
		this.charging = false
		if (this.me.act.winds && this.me.act.t <= this.me.act.def.hold) this.me.stop()
	}

	// What met nothing is paid for: a cut, a loaded blow, and a dash before an enemy who was not striking.
	private late(act: Act) {
		if (act.def.dash) return this.me.wasted ? this.me.feel.dash.late : 0
		if (act.struck) return 0
		if (act.def.cuts) return this.me.feel.cut.late
		return act.def.heavy ? this.me.feel.load.late : 0
	}

	private canDefendAir(word: number) {
		// Natural walk-off coyote window allows one takeoff jump without granting double jumps.
		if (word === Word.Jump && this.me.coyote > 0 && this.me.act.name === 'leap') return true
		if (word === Word.Jump && Option.isSome(this.me.kicks)) return true
		// Once falling hard, buffer the dodge for touchdown instead of braking in mid-air.
		if (word === Word.Dodge && this.me.vy < -this.me.feel.dash.tooFast) return false
		return word === Word.Dodge && !this.me.airdash
	}

	// Out of the move he is in.
	private canBreak(word: number) {
		const act: Act = this.me.act
		if (act.name === 'thud' && word === Word.Dodge && this.me.rollBuffered) return true
		if (act.name === 'parry' && word === Word.Parry) return act.t + act.held >= this.me.feel.parry.again
		if (act.struck) return this.me.slow <= 0.03
		// A jump out of the end of a dash takes its speed along.
		if (act.def.dash && word === Word.Jump) return act.t >= act.def.lock[1]
		return this.unlocked(act)
	}

	private unlocked(act: Act) {
		return act.t < act.def.lock[0] || act.t >= act.def.lock[1] + this.late(act)
	}

	private canDefend(word: number) {
		if (word === Word.None || (word === Word.Dodge && this.me.pause > 0)) return false
		// A dash gets him off a friend's rope, however he hangs on it.
		if (this.me.hook.towed) return word === Word.Dodge
		if (this.me.hook.vaults) return false
		if (this.me.hook.swings) return word === Word.Dodge || word === Word.Jump
		if (this.me.alt > 0) return this.canDefendAir(word)
		return !this.me.act.on || this.canBreak(word)
	}

	private canAttack() {
		if (this.me.dead || this.me.alt > 0) return false
		if (!this.me.act.on) return true
		if (this.me.act.winds) return false
		return this.me.act.t >= this.me.act.def.next + this.late(this.me.act) && this.me.slow <= 0
	}

	// Asked for in the air, a dash rolls him out of a hard landing.
	private get rolls() {
		return this.defend === Word.Dodge && this.me.pause === 0 && this.me.alt > 0
	}

	private take(now: number) {
		if (now > this.defendUntil) this.defend = Word.None
		if (this.canDefend(this.defend)) {
			this.guard(this.defend, now)
			return
		}
		this.me.rollBuffered = this.rolls
		// Asked for on the rope, a cut comes when he stands.
		if ((this.me.act.flies && !this.me.hook.swings) || this.hauling || this.strikes(now)) return
		if (this.charging && !this.me.act.def.heavy && this.canAttack()) this.load()
	}

	// The blow he asked for, unless he waited too long for it.
	private strikes(now: number) {
		if (this.attack === Word.None) return false
		const keeps = this.me.act.def.cuts ? this.me.feel.cut.keeps : this.me.feel.press.keeps + MS
		if (now - this.attackAt <= keeps) return this.strike(now)
		this.attack = Word.None
		return false
	}

	// The speed it gives him to go out of the last jump into the next in time, at a run.
	private get flows() {
		const flows: Handling['jump']['flows'] = this.me.feel.jump.flows
		if (this.me.hurry === 0 || this.taps > 1 || this.stood >= flows.within) return 0
		return this.me.foe.dead || this.me.range > this.me.feel.run.alone ? flows.gains : 0
	}

	private guard(word: number, now: number) {
		this.me.hook.keeps()
		this.defend = Word.None
		this.me.rollBuffered = false
		if (this.me.alt <= 0) this.me.airdash = false
		if (word === Word.Jump) {
			this.jump()
		} else if (word === Word.Dodge) {
			this.dodge(now)
		} else {
			this.me.start('parry')
			this.me.act.let = !this.up
			this.me.act.wait = Option.isSome(this.threat)
			const free = this.long > this.me.feel.stick.looks ? this.to : this.me.yaw
			this.me.faceTo(
				Option.match(this.threat, {
					onNone: () => (this.me.locked ? this.me.toward : free),
					onSome: foe => this.me.wayTo(foe)
				})
			)
		}
	}

	private jump() {
		if (this.me.hook.swings) {
			this.me.hook.leaps(this.input)
			return
		}
		if (this.me.locked) this.me.faceTo(this.me.toward)
		else this.me.faces = false
		Option.match(this.me.kicks, {
			onNone: () => {
				this.me.jump(this.input.x, this.input.z, this.flows)
				this.taps = 0
			},
			onSome: wall => {
				this.me.kick(wall)
			}
		})
	}

	private dodge(now: number) {
		this.drop()
		if (this.me.hook.swings) this.me.hook.loose()
		this.me.airdash = this.me.alt > 0
		this.me.pause = this.me.feel.dash.pause * HZ
		this.me.stood.put(this.me.place.x, this.me.place.y + this.me.alt, this.me.place.z)
		this.me.wasted = this.me.locked && this.me.range < this.me.feel.dash.lateNear && !this.due
		const slips = this.me.alt <= 0 && now < this.cutAt + this.me.feel.dash.slips
		this.me.start('dodge', {as: slips ? 'slip' : 'dodge', dir: wrap(this.way - this.me.yaw)})
		this.me.faceTo(this.me.locked ? this.me.toward : this.me.yaw)
	}

	private strike(now: number) {
		const act: Act = this.me.act
		const held = this.attackAt - this.attackFrom
		const heavy = this.attack === Word.Heavy
		if (heavy && act.winds) {
			this.me.loose(clamp(act.held / this.me.feel.load.full))
		} else if (this.me.alt > this.me.feel.cut.falls && !heavy && act.def.falls === 0) {
			// Off a rope the blade goes the way he flew.
			if (this.me.hook.swings) this.me.hook.loose()
			this.me.strike('fallcut')
		} else if (this.canAttack() && (heavy || now >= this.cutAt)) {
			this.begin(now, held / 1000)
		} else {
			return false
		}
		this.attack = Word.None
		this.me.hook.keeps()
		return true
	}

	private begin(now: number, held: number) {
		if (this.attack === Word.Heavy) {
			this.load()
			this.me.loose(0)
			this.me.act.t = smaller(this.me.feel.load.tapsMost, held * this.me.feel.load.taps)
			this.me.chain = 0
			return
		}
		const follows = now - this.me.chainAt < this.me.feel.cut.chain
		this.me.chain = follows ? Number.increment(this.me.chain % ROW.length) : 1
		const first = this.me.chain === 1
		this.me.strike(ROW[Number.decrement(this.me.chain)] ?? '', first ? smaller(this.me.feel.cut.skips, held) : 0)
	}

	// A loaded blow belongs to one enemy, chosen at the press: whom he is locked on, else the nearest on any side, unless
	// the stick is held clearly another way. Nobody there: where he looks. After that the stick moves only the feet.
	private load() {
		this.me.hook.keeps()
		const other =
			this.long > this.me.feel.stick.walks && Math.abs(wrap(this.me.toward - this.to)) > this.me.feel.load.off
		const near = !this.me.foe.dead && this.me.foe.firm && this.me.range < this.me.feel.load.reach
		this.me.aimed = this.me.locked || (near && !other)
		this.me.strike('heavy')
	}

	// Half the way of the thumb walks, all of it runs, and a while of that with nobody near is a sprint. Locked on somebody
	// he keeps his front to it, whichever way he walks: a little slower sideways and back.
	private pace(asked: number) {
		const run: Handling['run'] = this.me.feel.run
		const stick: Handling['stick'] = this.me.feel.stick
		const long = smaller(1, asked)
		this.runsOn(long)
		if (long < stick.creeps) return 0
		const runs =
			run.pace + (long - stick.walks) * run.paceMore + run.long * smooth(this.me.sprint, run.longFrom, run.longTo)
		const free = long < stick.walks ? run.creep + run.creepMore * long : runs
		const pace = lerp(smaller(free, this.backwards), run.sprint, smooth(this.me.hurry, 0, 1))
		return this.me.act.winds ? smaller(pace, this.me.feel.load.runs) : pace
	}

	// How long he has run with nobody near. In the air it stands still.
	private runsOn(long: number) {
		const run: Handling['run'] = this.me.feel.run
		const runs = long > this.me.feel.stick.runs && (this.me.foe.dead || this.me.range > run.alone)
		if (runs && !this.me.act.on) {
			this.me.sprint = smaller(run.longMost, this.me.sprint + DT)
		} else if (!runs || !(this.me.act.name === 'leap' || this.me.hook.hangs)) {
			this.me.sprint = larger(0, this.me.sprint - DT * run.longFades)
		}
	}

	// The most he runs sideways or back from whom he is locked on.
	private get backwards() {
		const off = this.me.locked ? Math.abs(wrap(this.to - this.me.toward)) : 0
		const run: Handling['run'] = this.me.feel.run
		if (off < run.asideFrom) return Infinity
		return off < run.backFrom ? run.aside : run.back
	}

	// He sprints soon and stops soon, and is carried through jumps, dashes and ring grapples.
	private hurry(long: number) {
		const act: Act = this.me.act
		const run: Handling['run'] = this.me.feel.run
		const runs = long > this.me.feel.stick.sprints
		// A lifted thumb stops moving immediately, but doesn't have to earn sprint all over again.
		this.regrip = runs ? run.regrips : larger(0, this.regrip - DT)
		if (act.on && !act.def.dash && act.name !== 'leap' && !this.me.hook.hangs) {
			this.me.hurry = 0
		} else if (runs) {
			this.hurryUp(act)
		} else if (long >= this.me.feel.stick.creeps || this.regrip <= 0) {
			this.me.hurry = larger(0, this.me.hurry - 1 / (run.slows * HZ))
		}
	}

	private hurryUp(act: Act) {
		if (this.me.alt > 0) return
		if (!act.def.dash) this.me.hurry = smaller(1, this.me.hurry + 1 / (this.me.feel.run.speeds * HZ))
		else if (act.t > act.def.free - 0.03) this.me.hurry = 1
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
			if (this.attack !== Word.None) this.cleave(now)
			else if (this.charging) this.load()
		}
	}

	// Before an enemy the pull goes into the blow: it is the last of a row.
	private cleave(now: number) {
		if (this.attack === Word.Cut && this.me.range < this.me.feel.cut.meets + this.me.feel.cut.most) {
			this.me.chain = 2
			this.me.chainAt = now
		}
		this.strike(now)
	}

	private counts() {
		if (this.me.alt > 0) this.stood = 0
		else if (this.stood < 1) this.stood += DT
		if (this.stood >= this.me.feel.jump.flows.within) this.taps = 0
	}

	step(now: number) {
		this.counts()
		this.hauling = this.me.hook.closing
		if (this.me.dead) {
			this.me.want.put(0, 0, 0)
			this.me.sees = false
			this.me.hurry = 0
		} else {
			this.steer(now)
		}
		this.me.hook.rope.hears()
		if (this.me.act.def.power === 0) this.me.evaded.clear()
	}

	private steer(now: number) {
		const long = this.long
		this.me.locked = this.input.lock === this.me.foe.slot && !this.me.foe.dead
		if (this.me.locked && this.me.act.winds) this.me.aimed = true
		this.me.rests = long <= this.me.feel.stick.looks
		this.me.wish = this.me.rests ? this.me.yaw : this.to
		this.take(now)
		this.hurry(long)
		this.go(long)
		if (this.me.act.on) this.carryOn(now)
		this.look()
		this.me.sees = this.me.locked
	}

	private go(long: number) {
		const pace = this.pace(long)
		if (long > this.me.feel.stick.dead) this.me.want.put((this.input.x / long) * pace, 0, (this.input.z / long) * pace)
		else if (this.me.hook.coasts) this.me.want.set(this.me.velocity)
		else this.me.want.put(0, 0, 0)
	}

	// Running he looks where he goes, locked on somebody or not.
	private look() {
		if (this.me.act.on) {
			if (this.me.act.early) this.me.aim()
		} else if (this.me.locked && this.me.hurry === 0) {
			this.me.faceTo(this.me.toward)
		} else {
			this.me.faces = false
		}
	}

	private carryOn(now: number) {
		const act: Act = this.me.act
		if (act.wait) {
			act.wait = Option.isSome(this.threat)
			act.let = !act.wait && (act.let || !this.up)
		}
		const free = act.def.free + (act.def.cuts ? 0 : this.late(act))
		if (!this.me.rests && act.t >= free && this.me.slow <= 0) this.me.stop()
		if (!act.def.cuts) return
		this.cutAt = now + (act.def.next + this.late(act) - act.t) * 1000
		this.me.chainAt = now
	}

	// Gone, he lets go of all he holds. A blow already on its way goes on.
	leaves() {
		this.letGo()
		this.drop()
		this.forget()
		this.input.clear()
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
		tape.keep(this, 'attack', 'attackAt', 'attackFrom', 'charging', 'cutAt', 'defend', 'defendUntil', 'regrip')
		this.me.holdingJump = tape.flag({on: this.me.holdingJump})
		tape.keep(this, 'stood', 'taps', 'up', 'way', 'input')
	}
}
