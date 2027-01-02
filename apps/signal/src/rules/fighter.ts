import {Array, Equal, Function, Number, Option, Predicate, Schema, String} from 'effect'

import type {Hit} from './act.ts'
import {Body} from './body.ts'
import type {Start} from './body.ts'
import {SENTINEL} from './builds.ts'
// A body in a fight: whom it fights, what it can take, and what a blow does to it.
import {Rider} from './carriage.ts'
import {Drawn} from './drawn.ts'
import type {Chronicle, EventName} from './events.ts'
import {exactAtan2, exactCos, exactHypot, exactSin} from './exact.ts'
import type {Handling} from './handling.ts'
import {Hook} from './hook.ts'
import {KeeperRig} from './keeper-rig.ts'
import type {Kind} from './kinds.ts'
import type {Land} from './land.ts'
import {clamp, isFiniteNumber, larger, lerp, smaller, smooth, wrap} from './math.ts'
import type {Motion} from './motion.ts'
import {Part} from './skeleton.ts'
import {Slots} from './slots.ts'
import type {Tape} from './tape.ts'
import {Vec} from './vector.ts'
import {DT, HZ} from './wire.ts'

// Seconds a fallen enemy lies before it goes into the ink.
const LIES = 1.1

function partOf(part: number) {
	if (part === 3) return 'head'
	if (part < 2) return 'belly'
	return part > 3 && part < 8 ? 'leg' : 'top'
}

// What the struck place still has to give. It does so at once, while the rest of the picture stands.
class Jab {
	left = 0
	readonly chest = new Vec()
	readonly head = new Vec()
	readonly hips = new Vec()
	readonly place = new Vec()

	keep(tape: Tape) {
		tape.keep(this, 'left', 'chest', 'head', 'hips', 'place')
	}
}

// What else than a flinch a blow makes of a body.
export const Reaction = Schema.Literals(['broken', 'fall', 'limp', 'stagger'])
export type Struck = {
	// What it does to him, if the blow knows.
	readonly as: Option.Option<typeof Reaction.Type>
	readonly dir: Vec
	readonly height: number
	readonly power: number
	readonly side: number
	readonly up: number
	readonly wear: number
}

export type Ring = {
	readonly chronicle: Chronicle
	// Which of the kinds an enemy is.
	readonly kind: Kind
	readonly land: Land
	// Who is in a place, if there is somebody.
	readonly other: (slot: number) => Option.Option<Fighter>
	readonly slot: number
}

export class Fighter extends Body {
	readonly rider = new Rider()
	readonly slot: number
	// Kilograms.
	weight: number
	foe: Fighter = this
	full = 100
	// Dev can set up a second half before anybody crosses the leash.
	rehearsing = false
	// While the Stalker circles a fin, keep following it even on the blind side.
	finStep = 0
	get secondHalf() {
		return this.hp < this.full * (this.kind.build === SENTINEL ? 0.55 : 0.5)
	}

	private life = 100
	// Of his life, what no blow takes. Only Dev mode sets it.
	least = -Infinity
	// Steps in which nothing touches it.
	immune = 0
	// How much of it has gone into the ink, and for how long it has lain there.
	ink = 0
	vanish = 0

	// Its last step, slower while a blow bites.
	last = 0
	slow = 0
	// Hardened: a light blow does not throw it.
	steel = 0
	// The blows that threw it, one after another, those it took while it was open, and how long none came.
	flinch = 0
	taken = 0
	quiet = 0
	// Light cuts that came one right after the other.
	quick = 0
	rest = 0
	// It has had enough of being struck: from this it answers.
	bore = false
	enough = false
	spare = false
	// Torn paper turned to a line, by the side it will open to: 1 its right, -1 its left. And whether a cut went through it.
	thin = 0
	pierced = false
	struckBy = -1
	pinned = false

	// Which of the others a dash saved from this blow.
	readonly evaded = new Slots()

	// Hero: the way he wants to strike without a lock; whether the thumb rests; whose blow the loaded one is.
	wish = 0
	rests = false
	aimed = false
	airdash = false
	// He dashed when nobody struck.
	wasted = false
	// Steps until he can dash again, where the last one began, and when he asked too early.
	pause = 0
	readonly stood = new Vec()
	denied = -1e9

	// The next of three cuts and when the last one was, and seconds he has run with nobody near.
	chain = 0
	chainAt = -1e9
	sprint = 0
	// How far he is in a run, to 1.
	hurry = 0
	readonly hook: Hook
	readonly drawn = new Drawn(this)

	// How fast its edge cuts, from 0 to 1, and when it last scraped along something.
	fast = 0
	scraped = 0
	readonly rootBefore = new Vec()
	readonly tipBefore = new Vec()
	readonly partsBefore: readonly Part[] = Array.makeBy(12, () => new Part(0))
	private readonly keeper: Option.Option<KeeperRig>
	readonly jab = new Jab()

	private readonly chronicle: Chronicle
	private readonly eye = new Vec()
	friends = 0
	private readonly spot = new Vec()

	constructor(ring: Ring, start: Start) {
		super(ring.kind, ring.land, start)
		// Voice maps follow this body, not its slot or pose. A structural hash walks the
		// cyclic fight and changes on every step, so an ended voice cannot remove its key.
		Equal.byReferenceUnsafe(this)
		this.chronicle = ring.chronicle
		this.keeper = this.carved ? Option.some(new KeeperRig(this)) : Option.none()
		this.slot = ring.slot
		this.hook = new Hook(this, ring.land, ring.other)
		this.weight = this.kind.weight
		this.locked = this.kind.foe
		this.share(1)
		this.hp = this.full
	}

	override pose(dt: number) {
		if (Option.isNone(this.keeper)) {
			super.pose(dt)
			return
		}
		this.rig.lies = this.act.def.lying
		Option.map(this.keeper, keeper => keeper.write(dt))
		this.first = false
	}
	get hp() {
		return this.life
	}
	set hp(value: number) {
		this.life = larger(this.least, value)
	}
	rehearse() {
		this.rehearsing = true
		this.hp = this.full * 0.49
	}

	// Less than nothing gives some back.
	spend(life: number) {
		this.hp -= life
	}
	keepAlive(least: number) {
		this.least = least
	}
	// With the long-drop gravity curve, 5 m lands at 22 m/s and 15 m at 52.
	impact(speed: number) {
		if (speed <= this.feel.fall.hurts) return false
		const fraction = clamp((speed - this.feel.fall.hurts) / this.feel.fall.kills)
		this.spend(this.full * fraction * this.unbroken(speed))
		if (this.hp > 0) return false
		this.dead = true
		this.start('die')
		this.chronicle.say('die', this, {power: 1})
		return true
	}
	// The share of a fall that neither his blade nor a dash takes.
	private unbroken(speed: number) {
		if (this.act.def.falls > 0) return lerp(this.feel.fall.bladeHurts, 1, smooth(speed, 50, 58))
		return this.rollBuffered ? lerp(this.feel.fall.rollHurts, 1, smooth(speed, 40, 52)) : 1
	}

	get inCombat() {
		if (this.locked || !this.act.on) return this.locked
		return !(this.act.def.travels || this.hook.hangs)
	}

	get range() {
		return exactHypot(this.place.x - this.foe.place.x, this.place.z - this.foe.place.z)
	}

	get toward() {
		return this.wayTo(this.foe)
	}

	// It is after him, and so near.
	means(who: Fighter, within: number) {
		return this.foe === who && !this.dead && this.range < within
	}

	wayTo(other: Fighter) {
		return exactAtan2(other.place.x - this.place.x, other.place.z - this.place.z)
	}

	get firm() {
		return this.ink < 0.5
	}

	// The first fifth of a second of a dash goes through everything.
	get dashes() {
		return this.act.def.dash && this.act.t < this.feel.dash.through
	}

	// He has only just dashed: a blow that goes through where he stood would have met him.
	get slipped() {
		return this.pause > this.feel.dash.pause * HZ - this.feel.dash.meant * HZ
	}

	// How far he is from where his dash began.
	dashed(out: Vec) {
		return out.put(this.stood.x - this.place.x, this.stood.y - this.place.y - this.alt, this.stood.z - this.place.z)
	}

	// In the air the legs are drawn up: a blow finds none of their parts.
	tucks(part: number) {
		return this.alt > 0 && this.act.on && this.act.t > 0.05 && partOf(part) === 'leg'
	}

	// Nothing touches it, nor on the ground until it is up again.
	get away() {
		return this.immune > 0 || this.dashes || this.hook.towed || (this.act.def.lying && this.act.t < this.act.def.free)
	}

	// Off the ground by a jump of his own.
	get aloft() {
		return this.alt > 0 && this.act.name === 'leap' && this.act.from === 'jump'
	}

	// A red blow says dash or jump, and means either: the start of a jump goes through it as a dash does.
	get springs() {
		return this.aloft && this.act.t < this.feel.dash.through
	}

	awayFrom(blow: Motion) {
		return this.away || (blow.warn === 'red' && this.springs)
	}

	// Which move it is in, unlike every other move of anybody.
	get mark() {
		return this.act.on ? this.begun * 64 + this.slot : -1
	}

	// It is open to every blow.
	get open() {
		return (
			(this.carved && this.act.def.power > 0 && this.act.t > this.act.def.bite[1]) ||
			String.isNonEmpty(this.act.def.open) ||
			this.act.liesFlat ||
			this.act.bare
		)
	}

	turnThin(side: number) {
		if (this.thin === 0) this.pierced = false
		this.thin = side
	}

	pierce() {
		this.pierced = true
	}

	// Only who stands beside a line sees it wide, and can strike it.
	isEdgeTo(other: Fighter) {
		return this.thin !== 0 && Math.abs(exactCos(this.wayTo(other) - this.yaw)) <= 0.6
	}

	get leads() {
		return this.drawn.reaches
	}

	leadHand(hand: Vec, shoulder: Vec, dt: number) {
		if (this.rig.build.weapon.claw) this.drawn.draw(hand, shoulder, dt)
	}

	// How fast the foe comes along the way it faces.
	private get closing() {
		return this.foe.velocity.x * exactSin(this.face) + this.foe.velocity.z * exactCos(this.face)
	}

	// How far off the foe will be when a blow gets there.
	private get ahead() {
		return this.range + this.closing * this.feel.aim.leads
	}

	// Thrown off its feet along the ground. The door hangs for the hit; the struck body leaves it first.
	flies(x: number, z: number) {
		this.slow = this.feel.hitPause.hurled
		this.act.hurled = true
		this.velocity.x = x
		this.velocity.z = z
		this.gain.put(0, 0, 0)
	}

	bump(at: Vec, along: Vec, power: number) {
		this.chronicle.say('wall', this, {along, at, move: 'body', power})
	}

	tell(name: EventName, at: Vec, power: number) {
		this.chronicle.say(name, this, {at, power})
	}

	// How the move he has just begun is heard and seen, if its beginning is.
	tellStart() {
		const def: Motion = this.act.def
		if (def.heavy) {
			this.chronicle.say('charge', this, {at: this.blade.tip, power: 0})
		} else if (def.dash) {
			this.tellDash()
		} else if (def.falls > 0) {
			this.chronicle.say('fallcut', this, {at: this.spot.put(this.place.x, this.place.y + this.alt, this.place.z)})
		}
	}

	private tellDash() {
		const angle = this.yaw + this.act.dir
		const along = this.spot.put(exactSin(angle), 0, exactCos(angle))
		this.chronicle.say('dash', this, {along, at: this.rig.pelvis.at})
	}

	tellDashEnd() {
		const at: Vec = this.rig.pelvis.at
		if (this.velocity.length() > 0.1) {
			const along = this.spot.put(this.velocity.x, 0, this.velocity.z).unit()
			this.chronicle.say('dashend', this, {along, at, move: 'dodge'})
		} else {
			this.chronicle.say('dashend', this, {at, move: 'dodge'})
		}
	}

	// Nothing stands between the two at the height of a blow.
	clear(taller = 0) {
		this.eye.put(this.place.x, this.place.y + 1.1 + taller, this.place.z)
		this.spot.put(this.foe.place.x, this.foe.place.y + 1.1, this.foe.place.z)
		return Math.abs(this.place.y - this.foe.place.y) <= 1 + taller && this.contact.clear(this.eye, this.spot, taller)
	}

	// A blow goes where its owner faces. A cut's step is as long as the gap needs. A far turn first takes a little more.
	strike(name: string, at = 0) {
		this.start(name)
		const heavy: boolean = this.act.def.heavy
		this.course = heavy || this.locked ? this.yaw : this.wish
		const near = this.aim()
		if (this.kind.foe) return
		const cut: Handling['cut'] = this.feel.cut
		if (this.act.def.falls > 0) {
			this.act.launch = this.alt
		} else if (this.act.def.chain > 0) {
			this.act.reach = near ? clamp(this.ahead - cut.meets, cut.least, cut.most) : cut.free
		}
		const far = heavy ? 0 : Math.abs(wrap(this.face - this.yaw))
		if (far > cut.waitsFrom) this.act.t = -smaller(cut.waits, (far - cut.waitsFrom) / this.feel.turn.most)
		else if (at !== 0) this.act.t = at
	}

	// Whether the blow goes to its foe: a loaded one belongs to one enemy, any other turns to whom it is meant for.
	aim() {
		const aim: Handling['aim'] = this.feel.aim
		if (this.act.def.heavy) {
			if (this.aimed && !this.foe.dead) this.course = this.toward
			this.faceTo(this.course)
			return true
		}
		const off = wrap(this.toward - this.course)
		const meets = this.reaches(off)
		const most = this.kind.foe ? aim.helps : aim.turns
		const turns = this.locked ? clamp(off, -most, most) : off
		this.faceTo(this.course + (meets ? turns : 0))
		return this.kind.foe || meets
	}

	private reaches(off: number) {
		const aim: Handling['aim'] = this.feel.aim
		if (this.foe.dead) return false
		if (this.kind.foe) return this.range <= aim.reach && Math.abs(off) < 1
		if (!this.foe.firm) return false
		if (this.locked) return this.range < aim.reach
		return this.range < aim.near && Math.abs(off) < (this.rests ? 4 : aim.cone)
	}

	// Let go of: the longer it was held, the further the whole body goes. A foe who has stepped inside the blade's length
	// is met by its edge all the same, by a shorter step or one back.
	loose(level: number) {
		const load: Handling['load'] = this.feel.load
		this.act.let = true
		this.act.level = level
		const [first] = this.act.steps
		if (Predicate.isNotUndefined(first)) first.z += load.steps * level
		this.aim()
		const far = this.aimed && !this.foe.dead ? clamp(this.ahead - load.meets, -load.mostBack, load.most) : load.most
		this.act.reach = far / this.act.def.lunge.far
	}

	// So many fight it: neither eight nor one find it the wrong size. What share of life and balance it had, it keeps.
	share(friends: number) {
		if (!this.kind.foe || friends === this.friends) return
		this.friends = friends
		const size = 0.75 + 0.25 * friends
		const full = this.feel.stagger.life * size * this.kind.life
		const balance = this.feel.stagger.balance * size * this.kind.balance
		this.hp *= full / this.full
		this.full = full
		if (this.posture > 0) this.posture *= balance / this.balance
		this.balance = balance
	}

	private giveIn(dt: number) {
		if (this.jab.left <= 0) return
		const share = smaller(1, dt / this.jab.left)
		for (const name of ['place', 'hips', 'chest', 'head'] as const) {
			this.bearing.jolts[name].at.add(this.jab[name], share)
			this.jab[name].add(this.jab[name], -share)
		}
		this.jab.left -= dt
	}

	private steady(dt: number) {
		this.quiet += dt
		if (this.quiet > this.feel.stagger.flinches) this.flinch = 0
		if (this.posture < 0) {
			if (!this.act.def.lying && !this.act.kneels) this.posture = smaller(0, this.posture + dt)
			return
		}
		this.rest -= dt
		const back = this.kind.foe ? dt * this.feel.stagger.recovers * this.balance : dt * this.feel.stagger.recovers
		if (this.rest < 0) this.posture = larger(0, this.posture - back)
	}

	get sound() {
		return isFiniteNumber(
			this.place.x +
				this.place.y +
				this.place.z +
				this.alt +
				this.yaw +
				this.vy +
				this.velocity.x +
				this.velocity.z +
				this.hp
		)
	}

	advance(dt: number, clock = this.clock) {
		this.last = dt
		if (this.slow > 0) {
			const stop: Handling['hitPause'] = this.feel.hitPause
			this.last *= this.slow > stop.ends ? stop.share : lerp(1, stop.share, this.slow / stop.ends)
			this.slow -= dt
		}
		this.giveIn(dt)
		this.step(this.last, dt, clock)
		this.steel -= this.last
		this.steady(this.last)
	}

	// Where it was, for the way its parts go in the next step.
	remember() {
		this.rootBefore.set(this.blade.root)
		this.tipBefore.set(this.blade.tip)
		Array.forEach(this.rig.hurt(), (part, index) => {
			this.partsBefore[index]?.set(part.a, part.b)
		})
	}

	// The body thrown by a great blow has met the ground, or the knee has.
	get lands() {
		if (this.act.kneels) return this.act.halt || this.act.t > 1
		if (!this.act.def.lying || this.act.t > 0.9) return true
		return smaller(this.rig.pelvis.at.y, this.rig.chest.at.y) - 0.3 * this.k < this.place.y
	}

	comeDown() {
		if (this.struckBy < 0 || !this.lands || this.slow > 0) return
		const leg = this.rig.legs[this.act.def.kneel === 0 ? 0 : 1]
		const at: Vec = this.act.kneels ? leg.shin.at : this.rig.chest.at
		this.chronicle.say('critend', this, {at: this.spot.put(at.x, this.place.y, at.z)})
		if (this.act.name === 'fall') this.act.rate = 1.7
		this.struckBy = -1
	}

	// The sign before a blow, as long before it as a thumb needs.
	warn() {
		const sign: Motion['warn'] = this.act.def.warn
		if (String.isEmpty(sign) || this.act.sign || this.dead) return
		const left = this.act.until(this.act.contact)
		if (smaller(left, this.act.until(this.act.def.touch)) > this.act.def.tells) return
		this.act.sign = true
		const event = this.chronicle.say(sign, this, {at: this.blade.tip, power: this.act.def.power / 3.2})
		event.ms = larger(0, left * 1000)
	}

	// Told once in a blow. Out of a red one in time he is out of all of it, however long it lasts.
	missed(other: Fighter) {
		if (this.act.def.warn === 'red') this.act.met.add(other.slot)
		if (this.evaded.has(other.slot)) return
		this.evaded.add(other.slot)
		const event = this.chronicle.say('dodge', this, {at: other.rig.chest.at})
		event.target = other.slot
	}

	// Its blow is over. Whom a dash saved from all of it can dash again at once.
	spares(others: readonly Fighter[]) {
		for (const other of Array.filter(others, one => this.evaded.has(one.slot))) {
			other.pause = 0
			this.evaded.drop(other.slot)
		}
	}

	// Takes from its balance: was it the blow that used it up?
	tire(by: number) {
		if (this.posture < 0 || this.dead) return false
		this.rest = this.feel.stagger.calm
		this.posture += by
		if (this.posture < this.balance) return false
		this.posture = -this.feel.stagger.calm
		this.steel = 0
		this.flinch = 0
		this.taken = 0
		this.bore = false
		this.enough = false
		return true
	}

	counts(blow: {readonly light: boolean}) {
		const after = this.quiet < this.feel.stagger.quick ? Number.increment(this.quick) : 1
		this.quick = blow.light ? after : 0
	}

	// Its line is cut: whatever made it hard is gone.
	loosen() {
		this.drawn.letGo()
		this.steel = 0
		this.bore = false
		this.enough = false
	}

	// It takes light blows for a while; then it has had enough.
	bear(met: {readonly bears: boolean; readonly counts: boolean; readonly light: boolean; readonly spent: boolean}) {
		this.quiet = 0
		if (this.flinch === 0) this.spare = met.spent
		if (!met.counts) return
		if (this.open) {
			this.taken = Number.increment(this.taken)
			if (this.taken > 2 && met.light) this.enough = true
		} else if (met.bears) {
			if (this.steel <= 0) this.bore = true
			this.steel = larger(this.steel, this.feel.stagger.hardens)
		} else {
			this.flinch = Number.increment(this.flinch)
		}
	}

	// Whom it fights now, and so whom it looks at.
	turnTo(other: Fighter, nobody: Fighter) {
		this.foe = other
		this.sight = other.rig.head.at
		const there = other !== nobody
		this.sees = there && (this.kind.foe || this.sees)
	}

	// Who left is nobody's target any more.
	leaves(slot: number, nobody: Fighter) {
		if (this.foe.slot === slot) this.turnTo(nobody, nobody)
		if (this.struckBy === slot) this.struckBy = -1
		this.evaded.drop(slot)
		this.hook.leaves(slot)
		if (this.drawn.whom === slot) this.drawn.letGo()
	}

	free() {
		this.apart.put(0, 0, 0)
		this.pinned = false
	}

	clean(nth: number) {
		const met = this.contact.clean(nth)
		if (met) this.pinned = true
		return met
	}

	// The step is over. A fallen enemy lies a while and goes into the ink; a fallen friend stays where he can be raised.
	settle() {
		if (this.immune > 0) this.immune = Number.decrement(this.immune)
		if (this.pause > 0) this.pause = Number.decrement(this.pause)
		if (!this.dead) return
		if (this.kind.foe) {
			this.vanish += DT
			this.ink = clamp((this.vanish - LIES) / 0.9)
		} else if (this.act.name === 'fall' && this.act.t > 0.7) {
			this.act.t = smaller(this.act.t, 0.72)
		}
	}

	raise(hp: number, immune: number, options: {readonly rises: boolean}) {
		this.dead = false
		if (options.rises) this.start('rise')
		this.hp = this.kind.foe ? this.full : hp
		this.posture = 0
		this.ink = 0
		this.vanish = 0
		this.immune = immune
	}

	view(moveOf: (name: string) => number) {
		const name = this.act.kneels ? this.act.def.name : this.act.name
		return {
			dead: this.dead,
			full: this.full,
			hp: this.hp,
			immune: this.immune,
			move: moveOf(name),
			part: this.rider.part,
			returned: this.ground.returned,
			ride: this.ground.ride,
			t: this.act.t,
			vx: this.velocity.x,
			vz: this.velocity.z,
			x: this.place.x,
			y: this.place.y + this.alt,
			yaw: this.yaw,
			z: this.place.z
		}
	}

	// Where and which way a blow pushes, on the part it met: that part goes with the edge, the others are taken along.
	give(part: number, where: Vec, edge: Vec, power: number) {
		const x: number = this.seen(this.spot, edge.x, edge.z).x
		const z: number = this.spot.z
		const at = this.seen(this.eye, where.x - this.rig.chest.at.x, where.z - this.rig.chest.at.z)
		const round = clamp((at.z * x - at.x * z) / 0.2, -1, 1)
		const jab: Handling['hitJolt'] = this.feel.hitJolt
		const by = jab[partOf(part)]
		this.jab.place.put(
			x * jab.place.aside * power,
			(smaller(0, edge.y) * 0.06 - by.down) * power,
			z * jab.place.ahead * power
		)
		this.jab.hips.put(round * 0.1 * power, z * by.hips * power, -x * by.hips * power)
		this.jab.chest.put(
			round * by.chestTurn * power,
			(z * by.chestNod + larger(0, -edge.y) * 0.1) * power,
			-x * by.chest * power
		)
		this.jab.head.put(round * by.headTurn * power, z * by.head * power, -x * by.head * power)
		this.jab.left = jab.lasts
		for (const vec of [this.jab.place, this.jab.hips, this.jab.chest, this.jab.head]) vec.scale(jab.gives)
	}

	private motionOf(name: string, blow: Struck) {
		if (name === 'die') {
			// An enemy whom a light cut ends goes down on his knees, whichever side it came from.
			if (this.kind.foe && blow.power <= this.feel.stagger.flings.from) return 'die'
			return blow.dir.x * exactSin(this.yaw) + blow.dir.z * exactCos(this.yaw) < 0.2 ? 'dieback' : 'die'
		}
		if (name !== 'stagger') return name
		return this.kneels() === 0 ? 'stagger0' : 'stagger1'
	}

	// What the blow makes of its strength on this one.
	private felled(name: string, blow: Struck) {
		if (name === 'stagger') return smaller(blow.power, 2.6)
		return this.kind.foe && name === 'hurt' ? blow.power * (1 + 0.3 * this.tired) : blow.power
	}

	// How he lay, knelt or stood when a blow met him.
	private get lay() {
		const flat = this.act.liesFlat
		const low = this.act.def.lying && this.rig.above(this.rig.pelvis.at) < 0.35 * this.k
		return {flat, kneels: this.act.kneels && this.act.halt, lies: flat || low}
	}

	// Which motion throws him over, and where in it he already is.
	private deathStart(name: string, blow: Struck, was: Fighter['lay']) {
		if (this.carved && this.act.name === 'fall') return {as: 'die', t: smaller(0.94, 0.2 + this.act.t * 2.2)}
		// Match the back-fall keys while still descending, not just once flat.
		if (this.act.name === 'fall' && this.act.t < 0.33) {
			return {as: 'dieback', t: smaller(0.72, 0.2 + this.act.t * 2.2)}
		}
		if (was.lies) return was.flat ? {as: 'die', t: 0.92} : {as: 'dieback', t: 0.72}
		const as = this.motionOf(name, blow)
		if (!was.kneels) return {as, t: 0}
		return {as, t: as === 'die' ? 0.34 : 0.32}
	}

	private reaction(blow: Struck) {
		if (this.kind.foe) {
			const as = Option.getOrElse(blow.as, Function.constant('hurt' as const))
			if (as !== 'hurt') this.taken = 0
			return as
		}
		const stagger: Handling['stagger'] = this.feel.stagger
		this.posture += blow.wear
		this.rest = stagger.calmBorne
		const gone = this.posture >= stagger.balance || (blow.power >= stagger.throws && this.steel <= 0)
		const as = Option.getOrElse(blow.as, () => (gone ? ('fall' as const) : ('hurt' as const)))
		if (as !== 'hurt') this.posture = 0
		return as
	}

	// Thrown out of what it did, off its feet, or dead.
	suffer(blow: Struck) {
		if (this.dead) return
		const as = this.reaction(blow)
		const was = this.lay
		this.dead = this.hp <= 0
		const name = this.dead ? 'die' : as
		const power = this.felled(name, blow)
		this.start(name, this.dead ? this.deathStart(name, blow, was) : {as: this.motionOf(name, blow)})
		// A hit already carries the impact. Only distinct reactions need another cue.
		if (name !== 'hurt' && name !== 'fall') {
			this.chronicle.say(name, this, {along: blow.dir, power: power / 3.2})
		}
		this.checked()
		const hard = power * (this.dead && was.lies ? 0.2 : 1)
		this.bend(name, blow, hard)
		this.pushed(as, blow, hard)
		if (!was.lies) this.flung(blow)
		if (name === 'stagger') this.reel()
	}

	// The blow meets his own speed too.
	private checked() {
		const speed = exactHypot(this.velocity.x, this.velocity.z)
		if (speed > this.feel.hitPush.keeps) this.velocity.scale(this.feel.hitPush.keeps / speed)
	}

	private pushed(as: string, blow: Struck, power: number) {
		const push: Handling['hitPush'] = this.feel.hitPush
		this.thrust(blow.dir, power * (push.gives * (as === 'hurt' ? 1 : push.throws)), -blow.side, blow.height)
	}

	private reel() {
		const thrust: Handling['hitPush'] = this.feel.hitPush
		this.bearing.leanSpeed.x += this.act.hit.z * thrust.reels
		this.bearing.leanSpeed.z -= this.act.hit.x * thrust.reels
	}

	// A light cut lets him sink where he stands, a heavy one takes him off his feet. A boss is too heavy for that.
	private flung(blow: Struck) {
		if (!this.dead || !this.kind.foe || this.carved) return
		const flings: Handling['stagger']['flings'] = this.feel.stagger.flings
		const share = smooth(blow.power, flings.from, flings.to)
		if (share <= 0) return
		this.velocity.add(blow.dir, flings.far * share)
		this.leave(flings.up * share)
	}

	// How his body gives way to it.
	private bend(name: string, blow: Struck, power: number) {
		const way = this.seen(this.spot, blow.dir.x, blow.dir.z)
		const hit: Hit = this.act.hit
		hit.x = way.x
		hit.z = way.z
		hit.side = -blow.side
		hit.up = blow.up
		hit.power =
			clamp(power / 3.6, 0.5, 1.5) * (name === 'hurt' ? this.feel.hitPose.hurt : 1) * (this.act.def.lying ? 0.4 : 1)
	}
	override keep(tape: Tape) {
		super.keep(tape)
		tape.keep(this, 'evaded', 'hook')
		if (this.rig.build.weapon.claw) this.drawn.keep(tape)
		tape.keep(this, 'denied', 'pause', 'stood', 'chain', 'chainAt', 'sprint', 'hurry', 'fast', 'flinch', 'friends')
		if (!this.kind.foe) this.rider.keep(tape)
		tape.keep(this, 'full', 'hp', 'immune', 'ink', 'last', 'quick', 'quiet', 'rest', 'scraped', 'slow', 'steel')
		tape.keep(this, 'struckBy', 'taken', 'vanish', 'thin', 'wish', 'aimed', 'airdash', 'bore', 'enough', 'locked')
		tape.keep(this, 'pierced', 'rehearsing', 'rests', 'spare', 'wasted')
		this.keepAlive(tape.flag({on: this.least > 0}) ? 1 : -Infinity)
		tape.keep(this, 'jab', 'rootBefore', 'tipBefore')
		for (const part of this.partsBefore) {
			part.a.keep(tape)
			part.b.keep(tape)
		}
	}
}
