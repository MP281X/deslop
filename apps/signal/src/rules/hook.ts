// The hook: a rope between him and somebody, or something of the land. A friend and a light enemy come to him. On all else
// he swings. Only the shoulder of a giant still takes him up by itself.
import {Array, Number, Option, Predicate, pipe} from 'effect'

import type {Act} from './act.ts'
import {SENTINEL} from './builds.ts'
import {Course} from './course.ts'
import {exactAtan2, exactCos, exactExp, exactHypot, exactSin} from './exact.ts'
import type {Fighter} from './fighter.ts'
import type {Handling} from './handling.ts'
import {holdsAt, meantBy} from './holds.ts'
import type {Land} from './land.ts'
import type {Flat} from './math.ts'
import {clamp, EIGHTHS, forRange, larger, lerp, smaller, smooth, wrap} from './math.ts'
import type {Pose} from './motion.ts'
import {Passage, ROPE, shoulderOf} from './passage.ts'
import {BACK, Rope} from './rope.ts'
import type {Tape} from './tape.ts'
import {Vec} from './vector.ts'
import {ACTORS, DT, FRIENDS, LAND} from './wire.ts'

// Metres beyond which an enemy is no danger to who lands there.
const DANGER = 8
// Steps between two looks at what has come before his rope.
const SNAGS = 4
const ENEMY_SLOTS = Array.range(FRIENDS, Number.decrement(ACTORS))

function planted(one: Fighter, far: number) {
	const act: Act = one.act
	if (one.dead || far > 9 || far < 1) return false
	const weight = act.name === 'weight'
	if (!weight && act.name !== 'rip') return false
	// Leave the flight and both ends of a network step inside the plant.
	const budget = 0.31 + far * 0.034
	return act.t >= (weight ? 0.95 : 1.32) && act.t + budget <= (weight ? 1.94 : 2.51)
}

export class Hook {
	// How far the left arm has gone to the rope.
	arm = 0
	// What the rope holds on to, for who hangs on it and for who pulls.
	readonly at = new Vec()
	readonly course = new Course()

	// Whose rope draws him, -1 for nobody's.
	by = -1
	private readonly fighter: Fighter
	private readonly land: Land
	// He lies there and is drawn as he lies, without a step or a pose of his own.
	limp = false
	private readonly other: (slot: number) => Option.Option<Fighter>
	// It has bitten.
	out = false
	readonly passage: Passage
	// Somebody comes to him on the rope he has thrown.
	pulls = false
	since = 0
	speed = 0
	readonly tilt = new Vec()
	readonly tiltSpeed = new Vec()
	// Which way the legs hang.
	readonly trail = new Vec(0, -1, 0)
	readonly trailSpeed = new Vec()
	// Whom he has thrown it at, `LAND` for what stands there, -1 for nothing.
	who = -1

	// It flies and has not bitten: he goes on with whatever he does.
	flying = false
	readonly rope: Rope
	// The hold of the land it was thrown at, or the eye of a giant.
	readonly eyelet = new Vec()
	private readonly from = new Vec()
	private readonly goal = new Vec()
	private readonly spot = new Vec()
	private readonly wished = new Vec()

	constructor(fighter: Fighter, land: Land, other: (slot: number) => Option.Option<Fighter>) {
		this.fighter = fighter
		this.land = land
		this.other = other
		this.passage = new Passage(land)
		this.rope = new Rope(fighter, {at: this.at, land, passage: this.passage})
	}

	// Shared by the sign on the target and the pilot accepting the throw.
	get available() {
		return (
			!this.fighter.dead &&
			!this.pulls &&
			!this.flying &&
			(!this.fighter.act.flies || this.swings) &&
			!this.fighter.act.def.lying &&
			this.fighter.act.name !== 'hurt' &&
			!(this.fighter.act.on && this.fighter.alt <= 0 && this.fighter.slow > 0.03)
		)
	}

	// On somebody's rope: nothing strikes him there.
	get towed() {
		return this.by >= 0 && (this.limp || this.fighter.act.flies)
	}

	// His rope is out.
	get taut() {
		return this.fighter.act.hauls || this.pulls || this.flying || this.swings
	}

	// Seconds from his hand to its hold.
	get flight() {
		const rope: Handling['rope'] = this.fighter.feel.rope
		return this.pulls || this.fighter.act.hauls ? this.fighter.feel.hook.out : rope.out + this.rope.far / rope.fliesAt
	}

	// A friend can take his time; only an enemy delays a queued blow.
	get closing() {
		return (
			this.fighter.act.hauls ||
			(this.pulls && this.who >= FRIENDS && (!this.out || Option.exists(this.other(this.who), prey => prey.hook.towed)))
		)
	}

	// Off the ground by his own rope.
	get hangs() {
		return this.swings || this.vaults
	}

	get swings() {
		return this.fighter.act.name === 'swing'
	}

	// His arms are out for a rope, or still are from one.
	get stretches() {
		return this.swings || this.arm > 0 || this.coasts
	}

	// Whom he flies to, or round.
	get hauled() {
		return (this.fighter.act.hauls || this.swings) && this.who !== LAND
			? Option.filter(this.other(this.who), foe => !foe.dead)
			: Option.none<Fighter>()
	}

	// It takes him up to a shoulder by itself. Once accepted the flight is independent of death, interruption or a change
	// of target.
	get vaults() {
		return this.fighter.act.hauls
	}

	// The hook has not bitten yet: nothing makes him leap.
	get waits() {
		return this.vaults && !this.out
	}

	private get left() {
		return this.course.left
	}

	private here() {
		return this.from.put(this.fighter.place.x, this.fighter.place.y + this.fighter.alt, this.fighter.place.z)
	}

	// Who is thrown at comes to him.
	comes(who: number) {
		return Option.exists(this.other(who), one => !one.kind.foe || one.weight < this.fighter.weight)
	}

	// Whether it can be thrown there now; with some slack, whether it still holds. It leaves behind the way from there to him.
	reaches(who: number, slack = 0) {
		return Option.exists(this.other(who), one =>
			one.kind.build === SENTINEL ? this.shoulder(one) : this.holds(one, slack) && (!this.comes(who) || this.leads(one))
		)
	}

	get eye() {
		return this.fighter.kind.build === SENTINEL
	}

	get target() {
		if (this.eye) return this.fighter.rig.neck.point(this.eyelet, 0, 0.8, 0)
		return this.fighter.rig.chest.at
	}

	private shoulder(one: Fighter) {
		const at: Vec = one.hook.target
		const here = this.here()
		if (!planted(one, here.distance(at))) return false
		this.passage.gather(here, at)
		const direction = exactAtan2(here.x - one.place.x, here.z - one.place.z)
		if (
			!this.passage.sees(here, at) ||
			!this.lands(one.place, 1.56 * exactSin(direction), 1.56 * exactCos(direction))
		) {
			return false
		}
		this.goal.y += 2.45
		return this.passage.rises(here, this.goal)
	}

	private holds(one: Fighter, slack: number) {
		if (one === this.fighter || one.hook.taut || one.hook.towed || (one.dead && one.kind.foe)) return false
		const here = this.here()
		const maximum = (one.kind.foe ? ROPE.prey : ROPE.friend) + slack
		if (!Number.between(here.distance(one.place), {maximum, minimum: ROPE.least})) return false
		this.passage.gather(here, one.place)
		return this.passage.sees(here, one.rig.chest.at)
	}

	// A friend comes to his side and a light enemy to stand before him.
	private leads(one: Fighter) {
		if (!one.kind.foe) return this.besides(one)
		const at: Vec = this.fighter.place
		const x = one.place.x - at.x
		const z = one.place.z - at.z
		const share = this.fighter.feel.hook.front / larger(0.01, exactHypot(x, z))
		return this.lands(at, x * share, z * share) && this.passage.leads(one.place, this.goal)
	}

	// The land has something to bite where the sign stood, and nothing stands before it. It changes nothing: the sign asks
	// for the next hold while he still swings on this one.
	finds(code: number) {
		const here = this.here()
		return Array.findFirst(holdsAt(this.land, meantBy(here, code)), at => {
			this.passage.gather(here, at)
			return shoulderOf(here, this.spot).distance(at) <= ROPE.hold + ROPE.slack && this.passage.sees(here, at)
		})
	}

	private lands(from: Vec, x: number, z: number) {
		this.goal.put(from.x + x, from.y, from.z + z)
		const y = Option.getOrUndefined(this.passage.stands(this.goal))
		if (Predicate.isUndefined(y)) return false
		this.goal.y = y
		return true
	}

	// To whichever side of him is furthest from every enemy.
	private besides(friend: Fighter) {
		const foes = Array.getSomes(Array.map(ENEMY_SLOTS, slot => Option.filter(this.other(slot), foe => !foe.dead)))
		const me = this.fighter
		const sides = Array.map(EIGHTHS, turn => {
			const x = exactSin(me.yaw + turn) * this.fighter.feel.hook.side
			const z = exactCos(me.yaw + turn) * this.fighter.feel.hook.side
			return {
				calm: Array.reduce(foes, DANGER + 0.3 * Math.abs(exactSin(turn)), (least, foe) =>
					smaller(least, exactHypot(foe.place.x - me.place.x - x, foe.place.z - me.place.z - z))
				),
				x,
				z
			}
		})
		const from = this.wished.put(friend.place.x, friend.place.y + friend.alt, friend.place.z)
		return pipe(
			sides,
			Array.sortWith(side => -side.calm, Number.Order),
			Array.some(side => this.lands(me.place, side.x, side.z) && this.passage.leads(from, this.goal))
		)
	}

	// Whom he has thrown it at is gone.
	leaves(slot: number) {
		if (this.pulls && this.who === slot) this.slip()
	}

	// At the land itself, where the sign stood.
	bite(at: Vec) {
		this.eyelet.set(at)
		this.fire(LAND)
	}

	fire(who: number) {
		if (this.swings) this.loose()
		this.by = -1
		this.who = who
		this.since = 0
		this.speed = 0
		this.out = false
		this.pulls = this.comes(who)
		this.hold(who)
		this.rope.lets = false
		this.fighter.ready = false
		const from = this.here()
		this.fighter.tell('hook', from.put(from.x, from.y + 1.4, from.z), 1)
		if (Option.exists(this.other(who), one => one.kind.build === SENTINEL)) {
			// A planted shoulder does not move: the way that was free as he threw is still free when the hook bites.
			this.sets(from, this.passage.bend, this.goal)
			this.fighter.start('haul')
			if (this.fighter.alt > 0) this.lift()
		} else if (!this.pulls) {
			this.flying = true
		} else if (this.fighter.alt <= 0) {
			this.fighter.start('tug')
		}
	}

	// The rope goes to where somebody is.
	private hold(who: number) {
		if (who === LAND) this.at.set(this.eyelet)
		else Option.map(this.other(who), one => this.at.set(one.hook.target))
	}

	// What comes between him and its hold holds it from there on: it lies round the edge of that, and the rest is shorter.
	private snags() {
		const here = this.here()
		this.passage.gather(here, this.eyelet)
		const own = 0.12 / larger(0.12, shoulderOf(here, this.spot).distance(this.eyelet))
		Option.map(this.passage.meets(this.spot, this.eyelet, own), at => {
			this.rope.length = larger(0, this.rope.length - at.distance(this.eyelet))
			this.at.set(this.eyelet.set(at))
		})
	}

	// It finds no hold, or loses it.
	private slip() {
		this.drop()
		this.fighter.tell('letgo', this.fighter.rig.arms[0].hand.at, 1)
	}

	drop() {
		this.flying = false
		this.pulls = false
		this.out = false
		this.who = -1
		this.by = -1
		this.limp = false
	}

	// Let go by a rope he flies on without the stick.
	get coasts() {
		return this.fighter.released
	}

	// On his feet: his arm goes with the rope while somebody comes, and what the flight did to his body fades.
	rest(dt: number) {
		const share = exactExp(-dt * 12)
		this.tilt.scale(share)
		this.tiltSpeed.scale(share)
		this.rope.rest(dt)
		if (this.pulls) this.tug(dt)
		else if (this.flying) this.flies(dt)
		const holds = (this.pulls || this.flying) && this.fighter.act.def.power === 0
		this.arm = holds ? 1 - (1 - this.arm) * exactExp(-dt * 48) : this.arm * exactExp(-dt * 16)
		if (this.arm < 0.001) this.arm = 0
	}

	// The hook is on its way: the further, the longer.
	private flies(dt: number) {
		this.since += dt
		this.hold(this.who)
		if (this.since < this.flight) return
		if (this.isGone || this.fighter.dead || this.fighter.act.def.lying || this.rope.far > ROPE.hold + 2 * ROPE.slack) {
			this.slip()
			return
		}
		this.flying = false
		this.out = true
		if (this.who === LAND) this.snags()
		this.rope.bites({round: this.who !== LAND})
		this.fighter.tell('bite', this.at, 1)
	}

	// Whom it holds is dead or has left.
	private get isGone() {
		return this.who !== LAND && !Option.exists(this.other(this.who), one => !one.dead)
	}

	// One step on the rope.
	private sway(dt: number) {
		const fighter: Fighter = this.fighter
		fighter.act.t = smaller(fighter.act.t + dt, 1)
		fighter.hang(dt)
		this.arm = 1 - (1 - this.arm) * exactExp(-dt * 48)
		if (this.who === LAND && this.rope.steps % SNAGS === 0) this.snags()
		this.hold(this.who)
		if (this.isGone) {
			this.loose()
			return
		}
		const was = this.wished.put(fighter.velocity.x, fighter.vy, fighter.velocity.z)
		this.rope.sway(dt)
		this.trailBehind(dt, was)
		this.face(dt)
		this.right(dt)
		if (!this.ends() && this.rope.lets && this.rope.ripe) this.parts()
	}

	// Whether it is over by itself. What he lets go of later than that is taken back to where he did.
	private ends() {
		if (this.rope.grounded) this.stands()
		else if (this.rope.crests) this.leaps(this.rope.onward)
		else if (this.rope.arrives) this.springs()
		else return false
		this.rope.down = 0
		return true
	}

	// Under his soles there is ground. On the rope he does not stand on it, and off it he still has what that gave him.
	meets() {
		if (this.swings) this.rope.skims()
		else if (this.fighter.released) this.rope.fresh = this.fighter.feel.rope.fresh
		return this.swings
	}

	// The thumb is off the rope: at once, but never before it has pulled at all. Heard late, he goes the way he would have
	// gone: back to where he was then, and on from there.
	letsGo(late: number) {
		if (this.flying || (this.swings && !this.rope.ripe)) this.rope.lets = true
		// It had set him down before the word came, and not yet when he said it.
		const isAfter = this.available && this.rope.down < late && late < BACK
		if (this.swings ? !this.rope.ripe : !isAfter) return
		const steps = this.rope.rewind(late)
		this.parts()
		forRange(0, steps, nth => {
			this.rope.wanted(steps - nth)
			this.fighter.sampleEnv()
			this.rest(DT)
			this.fighter.travel(DT)
			this.fighter.ground.shore(DT)
		})
	}

	// What he asked for since it set him down is not taken back for a word that comes late.
	keeps() {
		this.rope.down = BACK
	}

	loose() {
		this.drop()
		this.rope.loose()
	}

	// Let go by himself. Where he skims water he skips off it, or he would sink at once.
	private parts() {
		if (this.rope.skips) this.springs()
		else this.loose()
	}

	private springs() {
		this.drop()
		this.rope.springs()
	}

	leaps(stick: Flat) {
		this.drop()
		this.rope.leaps(stick)
	}

	// It drew him over the ground until he stood.
	private stands() {
		this.drop()
		this.fighter.start('leap', {from: 'swing', t: 0.3})
		this.fighter.vy = -1
		this.fighter.touchdown()
	}

	private tug(dt: number) {
		this.since += dt
		const prey = Option.getOrUndefined(this.other(this.who))
		if (Predicate.isUndefined(prey)) {
			this.slip()
			return
		}
		this.at.set(prey.rig.chest.at)
		if (this.out) {
			if (prey.hook.by !== this.fighter.slot || !prey.hook.towed) this.drop()
			return
		}
		if (this.since < this.fighter.feel.hook.out) return
		if (prey.hook.towed || prey.hook.taut || prey.hook.refuses(this.since)) this.slip()
		else if (!prey.hook.busy) this.draw(prey)
	}

	private draw(prey: Fighter) {
		if (!this.reaches(this.who, ROPE.slack)) {
			this.slip()
			return
		}
		this.out = true
		prey.hook.come(this.fighter, this.passage, this.goal)
		this.fighter.tell('bite', this.at, 1)
	}

	// A light enemy that guards, attacks or springs aside beats the rope. A friend only has to dash.
	refuses(since: number) {
		const act: Act = this.fighter.act
		if (this.fighter.kind.foe) return this.fighter.steel > 0 || act.def.dash || this.strikes
		return since > this.fighter.feel.hook.patience || (act.def.dash && act.t < since)
	}

	private get strikes() {
		return this.fighter.act.def.power > 0 && this.fighter.act.t < this.fighter.act.def.next
	}

	// His own blow, dash or leap is never stopped halfway.
	get busy() {
		return (
			!this.fighter.dead &&
			(this.strikes || this.fighter.act.def.dash || this.fighter.act.flies || (this.fighter.alt > 0 && !this.limp))
		)
	}

	come(by: Fighter, passage: Passage, to: Vec) {
		this.drop()
		this.by = by.slot
		this.out = true
		this.speed = 0
		this.at.set(by.rig.arms[0].hand.at)
		this.sets(passage.from, passage.bend, to)
		this.fighter.airdash = false
		this.limp = this.fighter.dead || this.fighter.act.def.lying
		if (this.limp) {
			this.fighter.place.y += this.fighter.alt
			this.fighter.alt = 0
			return
		}
		this.fighter.start('tow')
		this.fighter.alt = larger(this.fighter.alt, 0.001)
	}

	private sets(from: Vec, bend: Vec, to: Vec) {
		this.course.from.set(from)
		this.course.bend.set(bend)
		this.course.to.set(to)
		this.course.measure()
	}

	travel(dt: number) {
		if (this.swings) {
			this.sway(dt)
			return
		}
		const act: Act = this.fighter.act
		act.t += dt
		this.fighter.hang(dt)
		if (act.hauls) this.arm = 1 - (1 - this.arm) * exactExp(-dt * 48)
		else this.hold(this.by)
		const x: number = this.fighter.velocity.x
		const y: number = this.fighter.vy
		const z: number = this.fighter.velocity.z
		if (this.out) this.pull(dt)
		else this.run(act, dt)
		if (this.fighter.act !== act) return
		this.trailBehind(dt, this.wished.put(x, y, z))
		this.face(dt)
		this.right(dt)
	}

	// Until it bites he slows down on the ground.
	private run(act: Act, dt: number) {
		const time: number = act.t
		const x: number = this.fighter.want.x
		const z: number = this.fighter.want.z
		this.since += dt
		this.fighter.act.t = time - dt
		this.fighter.want.put(0, 0, 0)
		this.fighter.travel(dt)
		this.fighter.want.put(x, 0, z)
		if (this.fighter.act !== act) return
		this.fighter.act.t = time
		if (this.since >= this.fighter.feel.hook.out) this.lift()
	}

	// What hangs from him feels the pull: legs and trunk swing the other way.
	private trailBehind(dt: number, was: Vec) {
		const v = this.fighter.velocity
		const ax = clamp((v.x - was.x) / dt, -60, 60)
		const ay = (this.fighter.vy - was.y) / dt
		const az = clamp((v.z - was.z) / dt, -60, 60)
		const fast = exactHypot(v.x, this.fighter.vy, v.z)
		const speed = fast === 0 ? 1 : fast
		const share = smooth(speed, 3, 15)
		const to = this.spot.put(
			(-v.x / speed) * share - ax * 0.008,
			-1 + (1 - this.fighter.vy / speed) * share * 0.92 - larger(0, ay) * 0.01,
			(-v.z / speed) * share - az * 0.008
		)
		if (this.out && !this.swings) {
			const ends = smooth(this.left, 3.4, 0.5)
			to.put(lerp(to.x, (v.x / speed) * 0.42, ends), lerp(to.y, -0.8, ends), lerp(to.z, (v.z / speed) * 0.42, ends))
		}
		const long = to.length()
		const length = long === 0 ? 1 : long
		this.trailSpeed.x += ((to.x / length - this.trail.x) * 210 - this.trailSpeed.x * 19) * dt
		this.trailSpeed.y += ((to.y / length - this.trail.y) * 210 - this.trailSpeed.y * 19) * dt
		this.trailSpeed.z += ((to.z / length - this.trail.z) * 210 - this.trailSpeed.z * 19) * dt
		this.trail.add(this.trailSpeed, dt)
	}

	private facing() {
		if (this.flat >= 5) {
			const way = exactAtan2(this.fighter.velocity.x, this.fighter.velocity.z)
			// Swinging back he does not turn round.
			return this.swings && this.rope.hung > 0.3 && Math.abs(wrap(way - this.fighter.yaw)) > 2 ? way + Math.PI : way
		}
		if (this.swings) return this.fighter.yaw
		return exactAtan2(this.at.x - this.fighter.place.x, this.at.z - this.fighter.place.z)
	}

	private get flat() {
		return exactHypot(this.fighter.velocity.x, this.fighter.velocity.z)
	}

	private face(dt: number) {
		const off = wrap(this.facing() - this.fighter.yaw)
		const hook: Handling['hook'] = this.fighter.feel.hook
		const speed = clamp(off * hook.turns, -hook.turns, hook.turns)
		this.fighter.yawSpeed += (speed - this.fighter.yawSpeed) * (1 - exactExp(-dt * hook.answers))
		this.fighter.yaw += this.fighter.yawSpeed * dt
		this.fighter.base = this.fighter.yaw
	}

	// The trunk lies along the rope while it pulls, and rights itself before he stands.
	private right(dt: number) {
		const to = this.alongRope()
		const hook: Handling['hook'] = this.fighter.feel.hook
		this.tiltSpeed.x += ((to.x - this.tilt.x) * hook.stiff - this.tiltSpeed.x * hook.damps) * dt
		this.tiltSpeed.z += ((to.z - this.tilt.z) * hook.stiff - this.tiltSpeed.z * hook.damps) * dt
		this.tilt.add(this.tiltSpeed, dt)
	}

	private alongRope() {
		const y = this.at.y - this.fighter.place.y - this.fighter.alt - 1.2
		const to = this.fighter.seen(this.spot, this.at.x - this.fighter.place.x, this.at.z - this.fighter.place.z)
		const hangs = this.swings ? 1 : smooth(this.left, 0.6, 3.5)
		const share = this.out ? hangs : 0
		return this.spot.put(
			clamp(exactAtan2(larger(to.z, 0), larger(y, 0.5)) * 0.8, -0.2, 1.15) * share + (1 - share) * 0.42,
			0,
			clamp(-exactAtan2(to.x, larger(y, 2)) * 0.7, -0.7, 0.7) * share
		)
	}

	// Off the ground, the way that was free as he threw.
	private lift() {
		this.out = true
		this.sets(this.here(), this.course.bend, this.course.to)
		const way = this.spot.difference(this.course.bend, this.course.from).unit()
		const v: Vec = this.fighter.velocity
		this.speed = clamp(v.x * way.x + this.fighter.vy * way.y + v.z * way.z, 0, this.fighter.feel.hook.speed)
		if (this.fighter.alt <= 0) {
			this.fighter.alt = 0.001
			this.fighter.tell('jump', this.fighter.place, 1)
		}
		this.fighter.tell('bite', this.at, 1)
	}

	// One step along the curve: evenly faster, evenly slower, and no faster than its tightest turn is comfortable.
	private advance(dt: number) {
		const hook: Handling['hook'] = this.fighter.feel.hook
		const endSpeed = this.vaults ? this.fighter.feel.run.sprint : hook.last
		this.speed = smaller(
			smaller(
				smaller(hook.speed, Math.sqrt(hook.grows / larger(this.course.tight, 1e-6))),
				this.speed + hook.grows * dt
			),
			Math.sqrt(endSpeed * endSpeed + 2 * hook.brakes * larger(0, this.left))
		)
		return this.course.move(smaller(this.left, this.speed * dt), this.spot)
	}

	private pull(dt: number) {
		const to = this.advance(dt)
		const v: Vec = this.fighter.velocity
		v.x = (to.x - this.fighter.place.x) / dt
		v.z = (to.z - this.fighter.place.z) / dt
		this.fighter.vy = (to.y - (this.fighter.place.y + this.fighter.alt)) / dt
		this.fighter.ground.hang(to)
		if (this.left <= 0) this.arrive()
	}

	private arrive() {
		const fighter: Fighter = this.fighter
		const last: number = fighter.feel.hook.last
		const opens = this.by >= 0 && fighter.kind.foe
		const vaults: boolean = this.vaults
		fighter.velocity.scale(vaults ? 0 : last / larger(last, this.flat))
		fighter.gain.put(0, 0, 0)
		fighter.contact.trust(fighter.place)
		fighter.kicked.put(0, 0, 0)
		if (vaults) {
			fighter.leave(1.4, 0.05)
			fighter.start('leap')
			fighter.tell('jump', fighter.place, 1)
		} else {
			fighter.vy = -last
			fighter.touchdown()
		}
		fighter.ground.alight()
		this.drop()
		if (opens) fighter.start('broken')
	}

	// All of him along the curve as he lies. There a dead body lies down once more, as the ground is there.
	drag(dt: number) {
		this.fighter.drag(this.wished.difference(this.advance(dt), this.fighter.place))
		if (this.left > 0) return
		this.drop()
		this.fighter.ground.alight()
		this.fighter.act.t = smaller(this.fighter.act.t, this.fighter.act.def.rest - 0.4)
	}

	// How the trunk hangs in it.
	trunk(wish: Pose) {
		const c = exactCos(this.tilt.x)
		const s = exactSin(this.tilt.x)
		const y: number = wish.grip.y
		const z: number = wish.grip.z
		wish.hips.put(wish.hips.x + this.arm * 0.2, wish.hips.y + this.tilt.x * 0.85, wish.hips.z + this.tilt.z * 0.8)
		wish.chest.put(wish.chest.x + this.arm * 0.42, wish.chest.y + this.tilt.x, wish.chest.z + this.tilt.z)
		wish.grip.put(wish.grip.x, y * c - z * s, z * c + y * s)
		wish.blade.put(wish.blade.x, wish.blade.y - this.tilt.x * 0.35, wish.blade.z)
		wish.look.put(wish.look.x, wish.look.y - this.tilt.x * 0.55, wish.look.z)
	}

	legs(dt: number) {
		const legs = this.fighter.seen(this.spot, this.trail.x, this.trail.z)
		for (const foot of this.fighter.feet.pair) {
			const hind = foot.index !== this.fighter.lead
			const long = hind ? 0.66 : 0.82
			foot.hang(dt, {
				ahead: legs.z * long + (hind ? 0.16 : -0.08),
				drop: larger(hind ? 0.36 : 0.24, -this.trail.y * long),
				side: foot.side * 0.1 + legs.x * long * 0.8,
				tilt: lerp(20, 52, clamp(-legs.z)) - (hind ? 14 : 0),
				yaw: this.fighter.yaw
			})
		}
	}

	// Where the left palm holds the rope: on the way to the hook, as far as the arm goes.
	hand() {
		if (this.arm <= 0.001) return
		const [left] = this.fighter.rig.arms
		const size = this.fighter.rig.build
		const to = this.spot.difference(this.at, left.origin).unit()
		const far = (size.arm + size.fore) * 0.93 + size.hand
		left.grip.between(left.grip, to.sum(left.origin, to, far), this.arm)
		for (const arm of this.fighter.rig.arms) arm.reachOut()
	}

	keep(tape: Tape) {
		tape.keep(this, 'arm', 'by', 'since', 'speed', 'who', 'limp', 'out', 'pulls', 'flying', 'at', 'tilt')
		tape.keep(this, 'eyelet', 'rope', 'tiltSpeed', 'trail', 'trailSpeed', 'course')
	}
}
