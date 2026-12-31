// What a blow does to both when the edge has met somebody, and what a ward makes of it.
import {Array, Option, String, Struct, pipe} from 'effect'

import type {Act} from './act.ts'
import {SENTINEL} from './builds.ts'
import type {Chronicle, SayOptions} from './events.ts'
import {exactAtan2} from './exact.ts'
import type {Fighter} from './fighter.ts'
import {clamp, larger, wrap} from './math.ts'
import type {Motion} from './motion.ts'
import {Nearest, Vec} from './vector.ts'

// The cuts that follow on a first one.
const ROW = ['cut2', 'cut3']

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

// What a cut makes of him that nothing holds: the first that is true.
const REACTIONS: readonly {readonly as: string; readonly when: (hurt: Hurt) => boolean}[] = [
	{as: 'stagger', when: hurt => hurt.broke},
	{as: 'fall', when: hurt => hurt.full || hurt.open},
	{as: 'limp', when: hurt => hurt.cuts}
]

// From `land` a blow goes one of three ways: a guard or a door stops it dead (`knock`), a ward meets it blade on blade
// (`clash`), or it meets the body (`meet`), which turns it aside (`bounce`) or is hurt (`cut`).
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
		const hp: number = on.hp
		this.by = by
		this.on = on
		this.chronicle.between(by.slot, on.slot)
		this.dir.put(on.place.x - by.place.x, 0, on.place.z - by.place.z).unit()
		act.meets(on.slot)
		by.evaded.drop(on.slot)
		this.answer(act, met).harm = hp - on.hp
		this.chronicle.between(-1, -1)
	}

	private answer(act: Act, met: Met) {
		const on: Fighter = this.on
		// Behind his door nothing reaches him until he has swung it past somebody.
		if (this.armoured(act)) return this.knock(met)
		if (on.guarding && !on.act.on && this.comesFrom(on.yaw)) return this.knock(met)
		return this.wards(act.def) ? this.clash(act.def, met) : this.meet(act, met)
	}

	private armoured(act: Act) {
		const on: Fighter = this.on
		const iron = on.kind.build === SENTINEL && on.act.early && act.cuts && act.name !== 'fallcut'
		return (on.rig.build.weapon.gate || iron) && !on.open && !on.dead
	}

	// From before somebody who faces that way.
	private comesFrom(yaw: number) {
		return Math.abs(wrap(exactAtan2(-this.dir.x, -this.dir.z) - yaw)) < 1.5
	}

	private wards(def: Motion) {
		if (def.warn === 'red' || this.on.act.t <= this.on.act.def.ward[0]) return false
		if (this.on.act.t + this.on.act.held >= this.on.feel.parry.wards) return false
		return (this.on.faces && this.comesFrom(this.on.face)) || this.comesFrom(this.on.yaw)
	}

	private knock(met: Met) {
		this.by.blade.halt(1, 'rebound')
		this.by.slow = this.by.feel.hitPause.knocks
		return this.chronicle.say('block', this.on, {along: this.dir, at: met.where, share: met.share})
	}

	private meet(act: Act, met: Met) {
		const weighed = this.weigh(act)
		const broke = this.on.kind.foe && this.tires(weighed)
		if (weighed.bears && !broke && this.on.steel > 0 && !this.on.act.def.lying) {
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

	private scaleOf(act: Act) {
		const on: Fighter = this.on
		if (
			on.kind.build === SENTINEL &&
			act.name === 'fallcut' &&
			act.launch > 1.3 &&
			on.open &&
			(on.act.name === 'weight' || on.act.name === 'rip')
		) {
			return 4
		}
		return 1 + 0.5 * act.level
	}

	private weigh(act: Act) {
		const on: Fighter = this.on
		const light = !this.by.kind.foe && act.level <= 0.97
		const drawn = on.rig.build.weapon.claw && on.drawn.bare
		const cuts = drawn && !Array.contains(ROW, act.name)
		const spent = on.act.t > on.act.def.bite[1]
		const bears = light && !drawn && this.isHardened({spent})
		return {
			bears,
			cuts,
			drawn,
			full: act.level > 0.97 && on.steel <= 0,
			harm: act.def.harm * this.scaleOf(act) * (bears ? on.feel.stagger.borne : 1),
			kneels: on.act.knelt,
			light,
			loss: act.def.wear * (1 + 0.6 * act.level) + (cuts ? on.feel.stagger.cut : 0),
			open: on.open,
			power: act.def.power * (1 + 0.35 * act.level),
			reels: on.act.reels,
			spent
		} satisfies Weighed
	}

	// Against light blows: in steel, after three it did not take, or in the middle of its own.
	private isHardened(own: {readonly spent: boolean}) {
		const on: Fighter = this.on
		if (on.carved) return !on.open
		if (on.steel > 0 || on.flinch > (on.spare ? 2 : 1) - (on.kind.stout ? 1 : 0)) return true
		return on.act.def.power > 0 && on.act.t > 0.25 && !own.spent
	}

	private tires(weighed: Weighed) {
		this.on.counts({light: weighed.light && !weighed.kneels})
		const share = weighed.bears || this.on.steel > 0 ? this.on.feel.stagger.borne : 1
		return !weighed.kneels && this.on.tire(weighed.loss * share)
	}

	// Hardened, it turns the blade aside: nothing is cut, and whoever struck is open for a moment.
	private bounce(def: Motion, met: Met, power: number) {
		this.on.quiet = 0
		this.on.thrust(this.dir, power * 0.12, -def.side, 1)
		this.on.give(met.part, met.where, met.edge, 0.4)
		this.by.blade.halt(1, 'rebound')
		this.by.act.rate = 0.55
		this.by.slow = this.by.feel.hitPause.turned
		this.on.slow = this.on.feel.hitPause.turned
		const said = {along: this.dir, at: met.where, power: def.power / 3.2, share: met.share}
		return this.chronicle.say('block', this.on, said)
	}

	private cut(act: Act, met: Met, hurt: Hurt) {
		const told = this.tellCut(met, hurt)
		const side: number = act.def.side
		this.dir.put(this.dir.x + this.dir.z * side * 0.55, this.dir.y, this.dir.z - this.dir.x * side * 0.55).unit()
		// Loading he guards nothing, so it costs him more.
		const loads = this.loadsOn(act.def, hurt.wear)
		const harm = hurt.harm * (loads ? 1.5 : 1)
		this.on.hp -= hurt.kneels ? larger(hurt.harm, this.on.feel.stagger.kneels) : harm
		if (hurt.drawn) this.on.loosen()
		const hard = (loads && this.on.hp > 0) || this.stands(act, hurt)
		const counts = this.on.kind.foe && !hurt.broke && !hurt.kneels && !hurt.reels
		this.on.bear({bears: hurt.bears, counts, light: hurt.light, spent: hurt.spent})
		this.throwBack(act.def, met, {...hurt, hard})
		this.on.give(met.part, met.where, met.edge, hard ? 0.5 : clamp(hurt.power / 3.2, 0.8, 1.7))
		this.dwell(act, hurt)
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
		const on: Fighter = this.on
		if (on.kind.foe || on.act.name !== 'heavy' || !on.act.early || def.warn === 'red') return false
		return on.act.held >= on.feel.load.bears && this.balances(wear)
	}

	private balances(wear: number) {
		return this.on.posture + wear < this.on.feel.stagger.balance
	}

	// It is not thrown out of what it does.
	private stands(act: Act, hurt: Hurt) {
		if (this.on.hp <= 0) return false
		if (hurt.reels) return true
		if (hurt.broke || hurt.kneels || hurt.drawn) return false
		return this.on.kind.role === 'boss' || this.goesOn(act, hurt)
	}

	private goesOn(act: Act, hurt: Hurt) {
		const on: Fighter = this.on
		const [from, to] = on.act.def.armour
		const armoured = on.act.t > from && on.act.t < to && (on.kind.foe || this.balances(hurt.wear))
		// A blow already on its way with all that weight goes on through a fully loaded one.
		if (hurt.full) return on.act.def.iron && armoured
		return armoured || hurt.bears || on.steel > 0 || (hurt.open && act.name !== 'heavy')
	}

	private throwBack(def: Motion, met: Met, hurt: Hurt & {readonly hard: boolean}) {
		if (this.on.act.def.lying && this.on.act.t < 1.2 && this.on.hp > 0 && !hurt.broke) {
			this.on.velocity.x += this.dir.x * hurt.power * 0.3
			this.on.velocity.z += this.dir.z * hurt.power * 0.3
			return
		}
		if (hurt.hard) {
			this.on.posture += hurt.open ? 0 : hurt.wear
			this.on.rest = this.on.feel.stagger.calmBorne
			if (!this.on.carved) this.on.thrust(this.dir, hurt.power * 0.3, -def.side, hurt.height)
			return
		}
		this.on.suffer({
			as: pipe(
				REACTIONS,
				Array.findFirst(one => one.when(hurt)),
				Option.map(Struct.get('as'))
			),
			dir: this.dir,
			height: hurt.height,
			power: hurt.kneels ? 2.4 : hurt.power,
			share: met.share,
			side: def.side,
			up: def.up,
			wear: hurt.wear
		})
	}

	// The weight meets something: time holds its breath, the blade loses speed and the arms feel it.
	private dwell(act: Act, hurt: Hurt) {
		const deep = hurt.crit || hurt.kneels
		if ((hurt.full || hurt.crit) && this.on.act.name === 'fall') this.on.act.rate = 0.72
		this.on.slow = deep ? this.on.feel.hitPause.crit : act.def.stop
		this.by.slow = deep ? this.by.feel.hitPause.crit : act.def.stop
		this.by.blade.spin.scale(0.78)
		if (!act.runs) this.by.velocity.scale(0.4)
		this.by.bearing.jolts.chest.speed.y -= 0.5
	}

	// Blade on blade. In time it throws the blow back; late or held it only bears it.
	private clash(def: Motion, met: Met) {
		this.near.between(this.by.blade.root, this.by.blade.tip, this.on.blade.root, this.on.blade.tip)
		this.where.between(this.by.blade.root, this.by.blade.tip, this.near.along)
		this.other.between(this.on.blade.root, this.on.blade.tip, this.near.other)
		this.where.between(this.where, this.other, 0.5)
		// A door is met where it met him.
		if (String.isNonEmpty(def.gate)) this.where.set(met.where)
		const said = {along: this.dir, at: this.where, power: def.power / 3.2, share: met.share}
		if (this.on.act.t + this.on.act.held < this.on.feel.parry.throws) return this.parry(def, said)
		const told = this.chronicle.say('block', this.on, said)
		this.withstand(def)
		return told
	}

	private parry(def: Motion, said: SayOptions) {
		const told = this.chronicle.say('parry', this.on, said)
		if (this.by.act.runs) this.by.velocity.scale(0.25)
		const broke = this.by.tire(this.by.feel.stagger.parry)
		this.by.slow = this.by.feel.hitPause.crit
		this.on.slow = broke ? this.on.feel.hitPause.crit : this.on.feel.hitPause.parries
		if (broke) {
			this.chronicle.say('crit', this.on, said)
			this.by.struckBy = this.on.slot
		}
		const as = Option.some(broke ? 'stagger' : 'broken')
		const dir = this.other.scaled(this.dir, -1)
		this.by.suffer({as, dir, height: 0.8, power: 2.1, share: 1, side: -def.side, up: 1, wear: 0})
		this.on.start('ward')
		this.on.velocity.add(this.dir, 1.1)
		return told
	}

	private withstand(def: Motion) {
		this.by.slow = this.by.feel.hitPause.turned
		this.on.slow = this.on.feel.hitPause.bears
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
		this.on.bearing.jolts.chest.speed.y -= 3
		this.on.bearing.jolts.place.speed.z -= 0.6
		this.by.blade.spin.scale(0.3)
		if (this.on.act.let) this.on.start('ward')
	}
}
