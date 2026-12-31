// What a blow does to both when the edge has met somebody, and what a ward makes of it.
import {Option, String} from 'effect'

import type {Act} from './act.ts'
import type {Chronicle} from './events.ts'
import {exactAtan2} from './exact.ts'
import type {Fighter} from './fighter.ts'
import {SENTINEL} from './keeper-rig.ts'
import {clamp, larger, wrap} from './math.ts'
import type {Motion} from './motion.ts'
import {Nearest, Vec} from './vector.ts'

export type Met = {readonly edge: Vec; readonly part: number; readonly share: number; readonly where: Vec}

// All that is known of the two before anything has changed.
type Weighed = {
	readonly bears: boolean
	// It has its drawn arm out: he meets the bare line. One of a row of cuts frees him, but does not cut it.
	readonly cuts: boolean
	readonly drawn: boolean
	readonly full: boolean
	readonly harm: number
	readonly kneels: boolean
	readonly light: boolean
	readonly loss: number
	readonly open: boolean
	readonly power: number
	readonly reels: boolean
	readonly spent: boolean
}

type Hurt = Weighed & {readonly broke: boolean; readonly crit: boolean; readonly height: number; readonly wear: number}

export class Blow {
	private by: Fighter
	private on: Fighter
	private readonly chronicle: Chronicle
	private readonly dir = new Vec()
	private readonly near = new Nearest()
	private readonly other = new Vec()
	private readonly where = new Vec()

	constructor(chronicle: Chronicle, nobody: Fighter) {
		this.chronicle = chronicle
		this.by = nobody
		this.on = nobody
	}

	land(by: Fighter, on: Fighter, met: Met) {
		const act: Act = by.act
		this.by = by
		this.on = on
		const hp: number = on.hp
		this.chronicle.between(by.slot, on.slot)
		this.dir.put(on.place.x - by.place.x, 0, on.place.z - by.place.z).unit()
		act.meets(on.slot)
		by.meant(on)
		const guards = on.guarding && !on.act.on && Math.abs(wrap(exactAtan2(-this.dir.x, -this.dir.z) - on.yaw)) < 1.5
		const told = this.shut || guards ? this.knock(met) : this.answer(act, met)
		told.harm = hp - on.hp
		this.chronicle.between(-1, -1)
	}

	private answer(act: Act, met: Met) {
		return this.wards(act.def) ? this.clash(act.def, met) : this.meet(act, met)
	}

	// Behind his door nothing reaches him until he has swung it past somebody.
	private get shut() {
		const iron =
			this.on.kind.build === SENTINEL && this.on.act.early && this.by.act.cuts && this.by.act.name !== 'fallcut'
		return (this.on.rig.build.weapon.gate || iron) && !this.on.open && !this.on.dead
	}

	private knock(met: Met) {
		const said = {along: this.dir, at: met.where, share: met.share}
		const told = this.chronicle.say('block', this.on, said)
		this.by.blade.halt(1, 'rebound')
		this.by.slow = this.by.feel.hitPause.knocks
		return told
	}

	private wards(def: Motion) {
		const from = exactAtan2(-this.dir.x, -this.dir.z)
		return (
			((this.on.faces && Math.abs(wrap(from - this.on.face)) < 1.5) || Math.abs(wrap(from - this.on.yaw)) < 1.5) &&
			def.warn !== 'red' &&
			this.on.act.t > this.on.act.def.ward[0] &&
			this.on.act.t + this.on.act.held < this.on.feel.parry.wards
		)
	}

	private weigh(act: Act) {
		const light = !this.by.kind.foe && act.level <= 0.97
		const spent = this.on.act.t > this.on.act.def.bite[1]
		const strikes = this.on.act.def.power > 0 && this.on.act.t > 0.25 && !spent
		const drawn = this.on.rig.build.weapon.claw && this.on.drawn.bare
		const cuts = drawn && act.name !== 'cut2' && act.name !== 'cut3'
		const bears = light && !this.on.open && !drawn && (this.on.steel > 0 || this.on.worn || strikes || this.on.carved)
		const force =
			this.on.kind.build === SENTINEL &&
			act.name === 'fallcut' &&
			act.launch > 1.3 &&
			this.on.open &&
			(this.on.act.name === 'weight' || this.on.act.name === 'rip')
				? 4
				: 1 + 0.5 * act.level
		return {
			bears,
			cuts,
			drawn,
			full: act.level > 0.97 && this.on.steel <= 0,
			harm: act.def.harm * force * (bears ? this.on.feel.stagger.borne : 1),
			kneels: this.on.act.knelt,
			light,
			loss: act.def.wear * (1 + 0.6 * act.level) + (cuts ? this.on.feel.stagger.cut : 0),
			open: this.on.open,
			power: act.def.power * (1 + 0.35 * act.level),
			reels: this.on.act.reels,
			spent
		}
	}

	private meet(act: Act, met: Met) {
		const weighed = this.weigh(act)
		const hardened = weighed.bears || this.on.steel > 0
		const broke =
			this.on.kind.foe && !weighed.kneels && this.on.tire(weighed.loss * (hardened ? this.on.feel.stagger.borne : 1))
		if (this.on.kind.foe) this.on.counts({light: weighed.light && !weighed.kneels})
		if (weighed.light && !weighed.open && !weighed.drawn && !broke && this.on.steel > 0 && !this.on.act.def.lying) {
			return this.bounce(act.def, met, weighed.power)
		}
		return this.cut(act, met, {
			...weighed,
			broke,
			crit: broke || act.def.warn === 'red',
			height: clamp((met.where.y - this.on.place.y - 0.9 * this.on.k) / (0.5 * this.on.k), -0.6, 1.3),
			wear: this.on.kind.foe || this.on.steel > 0 ? 0 : weighed.loss
		})
	}

	// Hardened, it turns the blade aside: nothing is cut, and whoever struck is open for a moment.
	private bounce(def: Motion, met: Met, power: number) {
		const told = this.chronicle.say('block', this.on, {
			along: this.dir,
			at: met.where,
			power: def.power / 3.2,
			share: met.share
		})
		this.on.quiet = 0
		this.on.thrust(this.dir, power * 0.12, -def.side, 1)
		this.on.give(met.part, met.where, met.edge, 0.4)
		this.by.blade.halt(1, 'rebound')
		this.by.act.rate = 0.55
		this.by.slow = this.by.feel.hitPause.turned
		this.on.slow = this.on.feel.hitPause.turned
		return told
	}

	private tellCut(met: Met, hurt: Hurt) {
		const said = {along: met.edge, at: met.where, power: hurt.power / 3.2, share: met.share}
		const told = this.chronicle.say('hit', this.by, said)
		told.full = hurt.full
		if (hurt.crit) {
			this.chronicle.say('crit', this.by, said)
			this.on.struckBy = this.by.slot
		}
		return told
	}

	// He is hurt, and goes on loading.
	private loadsOn(def: Motion, wear: number) {
		return (
			!this.on.kind.foe &&
			this.on.act.name === 'heavy' &&
			this.on.act.held >= this.on.feel.load.bears &&
			this.on.act.early &&
			def.warn !== 'red' &&
			this.on.posture + wear < this.on.feel.stagger.balance
		)
	}

	private armoured(wear: number) {
		const [from, to] = this.on.act.def.armour
		return (
			this.on.act.t > from &&
			this.on.act.t < to &&
			(this.on.kind.foe || this.on.posture + wear < this.on.feel.stagger.balance)
		)
	}

	// It is not thrown out of what it does.
	private stands(act: Act, hurt: Hurt) {
		if (this.on.hp <= 0) return false
		if (hurt.reels) return true
		if (hurt.broke || hurt.kneels || hurt.drawn) return false
		if (this.on.kind.role === 'boss') return true
		// A blow already on its way with all that weight goes on through a fully loaded one.
		if (hurt.full) return this.on.act.def.iron && this.armoured(hurt.wear)
		return hurt.bears || (hurt.open && act.name !== 'heavy') || this.on.steel > 0 || this.armoured(hurt.wear)
	}

	private cut(act: Act, met: Met, hurt: Hurt) {
		const told = this.tellCut(met, hurt)
		const side: number = act.def.side
		this.dir.put(this.dir.x + this.dir.z * side * 0.55, this.dir.y, this.dir.z - this.dir.x * side * 0.55).unit()
		// Loading he guards nothing, so it costs him more.
		const firm = this.loadsOn(act.def, hurt.wear)
		const harm = hurt.harm * (firm ? 1.5 : 1)
		this.on.hp -= hurt.kneels ? larger(hurt.harm, this.on.feel.stagger.kneels) : harm
		if (hurt.drawn) this.on.loosen()
		const hard = (firm && this.on.hp > 0) || this.stands(act, hurt)
		const counts = this.on.kind.foe && !hurt.broke && !hurt.kneels && !hurt.reels
		this.on.bear({bears: hurt.bears, counts, light: hurt.light, spent: hurt.spent})
		this.throwBack(act.def, met, {...hurt, hard})
		if ((hurt.full || hurt.crit) && this.on.act.name === 'fall') this.on.act.rate = 0.72
		this.on.give(met.part, met.where, met.edge, hard ? 0.5 : clamp(hurt.power / 3.2, 0.8, 1.7))
		const deep = hurt.crit || hurt.kneels
		this.on.slow = deep ? this.on.feel.hitPause.crit : act.def.stop
		this.by.slow = deep ? this.by.feel.hitPause.crit : act.def.stop
		// The weight meets something: the blade loses speed and the arms feel it.
		this.by.blade.spin.scale(0.78)
		if (!act.runs) this.by.velocity.scale(0.4)
		this.by.bearing.kicks.chest.y -= 0.5
		return told
	}

	private throwBack(def: Motion, met: Met, hurt: Hurt & {readonly hard: boolean}) {
		if (this.on.act.def.lying && this.on.act.t < 1.2 && this.on.hp > 0 && !hurt.broke) {
			this.on.velocity.x += this.dir.x * hurt.power * 0.3
			this.on.velocity.z += this.dir.z * hurt.power * 0.3
		} else if (hurt.hard) {
			this.on.posture += hurt.open ? 0 : hurt.wear
			this.on.rest = this.on.feel.stagger.calmBorne
			if (!this.on.carved) this.on.thrust(this.dir, hurt.power * 0.3, -def.side, hurt.height)
		} else {
			const limp = Option.liftPredicate('limp', () => hurt.cuts)
			const down = hurt.full || hurt.open ? Option.some('fall') : limp
			this.on.suffer({
				as: hurt.broke ? Option.some('stagger') : down,
				dir: this.dir,
				height: hurt.height,
				power: hurt.kneels ? 2.4 : hurt.power,
				share: met.share,
				side: def.side,
				up: def.up,
				wear: hurt.wear
			})
		}
	}

	// Blade on blade. In time it throws the blow back; late or held it only bears it.
	private clash(def: Motion, met: Met) {
		const fine = this.on.act.t + this.on.act.held < this.on.feel.parry.throws
		this.near.between(this.by.blade.root, this.by.blade.tip, this.on.blade.root, this.on.blade.tip)
		this.where.between(this.by.blade.root, this.by.blade.tip, this.near.along)
		this.other.between(this.on.blade.root, this.on.blade.tip, this.near.other)
		this.where.between(this.where, this.other, 0.5)
		// A door is met where it met him.
		if (String.isNonEmpty(def.gate)) this.where.set(met.where)
		const said = {along: this.dir, at: this.where, power: def.power / 3.2, share: met.share}
		const told = this.chronicle.say(fine ? 'parry' : 'block', this.on, said)
		this.by.slow = fine ? this.by.feel.hitPause.crit : this.by.feel.hitPause.turned
		this.on.slow = fine ? this.on.feel.hitPause.parries : this.on.feel.hitPause.bears
		if (!fine) {
			this.withstand(def)
			return told
		}
		if (this.by.act.runs) this.by.velocity.scale(0.25)
		const broke = this.by.tire(this.by.feel.stagger.parry)
		if (broke) {
			this.chronicle.say('crit', this.on, said)
			this.by.struckBy = this.on.slot
			this.by.slow = this.by.feel.hitPause.crit
			this.on.slow = this.on.feel.hitPause.crit
		}
		this.by.suffer({
			as: Option.some(broke ? 'stagger' : 'broken'),
			dir: this.other.scaled(this.dir, -1),
			height: 0.8,
			power: 2.1,
			share: 1,
			side: -def.side,
			up: 1,
			wear: 0
		})
		this.on.start('ward')
		this.on.velocity.add(this.dir, 1.1)
		return told
	}

	private withstand(def: Motion) {
		const held = !this.on.act.let
		this.on.posture += def.wear * 0.8
		this.on.rest = this.on.feel.stagger.calmBorne
		this.on.hp -= def.harm * 0.12
		if (this.on.posture >= this.on.feel.stagger.balance || this.on.hp <= 0) {
			this.on.suffer({
				as: Option.none(),
				dir: this.dir,
				height: 0.6,
				power: def.power,
				share: 1,
				side: def.side,
				up: 0,
				wear: 0
			})
			return
		}
		this.on.velocity.add(this.dir, def.power * 0.8)
		this.on.bearing.kicks.chest.y -= 3
		this.on.bearing.kicks.place.z -= 0.6
		this.by.blade.spin.scale(0.3)
		if (!held) this.on.start('ward')
	}
}
