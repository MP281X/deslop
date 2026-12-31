// The hook: a rope between him and somebody, or an iron ring. The lighter one flies to the heavier one: a friend and a
// light enemy come to him, to every other enemy and to a ring he goes himself. One throw, one flight, one known landing.
import {Array, Number, Option, Predicate, pipe} from 'effect'

import type {Act} from './act.ts'
import {Course} from './course.ts'
import {exactAtan2, exactCos, exactExp, exactHypot, exactSin} from './exact.ts'
import type {Fighter} from './fighter.ts'
import type {Handling} from './handling.ts'
import {SENTINEL} from './keeper-rig.ts'
import {FIELD_RINGS} from './land.ts'
import type {Land} from './land.ts'
import {clamp, larger, lerp, smaller, smooth, wrap} from './math.ts'
import type {Pose} from './motion.ts'
import {Passage, ROPE, shoulderOf} from './passage.ts'
import type {Tape} from './tape.ts'
import {Vec} from './vector.ts'
import {ACTORS, FRIENDS, RINGS} from './wire.ts'

// Metres beyond which an enemy is no danger to who lands there.
const DANGER = 8
// Where he may stand before an enemy, from his own side of it round to its flanks.
const ROUND = [0, 0.5, -0.5, 1, -1] as const
const EIGHTHS = Array.makeBy(8, index => (index * Math.PI) / 4)
const ENEMY_SLOTS = Array.range(FRIENDS, Number.decrement(ACTORS))

export class Hook {
	// How far the left arm has gone to the rope, and how far the hook has flown.
	arm = 0
	tip = 0
	// What the rope holds on to, for who hangs on it and for who pulls.
	readonly at = new Vec()
	readonly course = new Course()

	// Whose rope draws him, -1 for nobody's.
	private by = -1
	private readonly fighter: Fighter
	private readonly land: Land
	// He lies there and is drawn as he lies.
	private limp = false
	// Arm on jump. The clock starts on release, never while braking into the lip.
	private coastTime = 0
	private readonly other: (slot: number) => Option.Option<Fighter>
	// It has bitten.
	private out = false
	readonly passage: Passage
	// Somebody comes to him on the rope he has thrown.
	pulls = false
	private since = 0
	private speed = 0
	private readonly tilt = new Vec()
	private readonly tiltSpeed = new Vec()
	// Which way the legs hang.
	private readonly trail = new Vec(0, -1, 0)
	private readonly trailSpeed = new Vec()
	// Whom he has thrown it at, or which ring, -1 for nothing.
	who = -1

	// The shoulder is a hold for a moment, not a rider. Once accepted the
	// flight is independent of death, interruption or a change of target.
	private vault = false
	private readonly eyelet = new Vec()
	private readonly from = new Vec()
	private readonly goal = new Vec()
	private readonly spot = new Vec()
	private readonly wished = new Vec()

	constructor(fighter: Fighter, land: Land, other: (slot: number) => Option.Option<Fighter>) {
		this.fighter = fighter
		this.land = land
		this.other = other
		this.passage = new Passage(land)
	}

	// Shared by the sign on the target and the pilot accepting the throw.
	get available() {
		return (
			!this.fighter.dead &&
			!this.pulls &&
			!this.fighter.act.flies &&
			!this.fighter.act.def.lying &&
			this.fighter.act.name !== 'hurt' &&
			!(this.fighter.act.on && this.fighter.alt <= 0 && this.fighter.slow > 0.03)
		)
	}

	// On somebody's rope: nothing strikes him there.
	get towed() {
		return this.by >= 0 && (this.limp || this.fighter.act.flies)
	}

	// Drawn as he lies, without a step or a pose of his own.
	get dragged() {
		return this.limp
	}

	// His rope is out.
	get taut() {
		return this.fighter.act.hauls || this.pulls
	}

	// A friend can take his time; only an enemy delays a queued blow.
	get closing() {
		return (
			this.fighter.act.hauls ||
			(this.pulls && this.who >= FRIENDS && (!this.out || Option.exists(this.other(this.who), prey => prey.hook.towed)))
		)
	}

	// Whom he flies to.
	get hauled() {
		return this.fighter.act.hauls && this.who < RINGS
			? Option.filter(this.other(this.who), foe => !foe.dead)
			: Option.none<Fighter>()
	}

	// The hook has not bitten yet: nothing makes him leap.
	get waits() {
		return this.fighter.act.hauls && !this.out
	}

	// Only a fixed hold can be vaulted off.
	get fixed() {
		return this.fighter.act.hauls && (this.who >= RINGS || this.vault)
	}

	// Jump releases a long pull early; near the lip, buffer it through landing.
	queueLaunch() {
		if (!this.fixed) return
		this.coastTime = this.fighter.feel.hook.coast
		if (this.out && this.left > this.fighter.feel.hook.lets) this.arrive()
	}

	// Metres a second on a rope that long.
	private zip(length: number) {
		const hook: Handling['hook'] = this.fighter.feel.hook
		return clamp(hook.speed + (length - hook.short) * hook.metre, hook.speed, hook.speedMost)
	}

	private get left() {
		return this.course.left
	}

	private here() {
		return this.from.put(this.fighter.place.x, this.fighter.place.y + this.fighter.alt, this.fighter.place.z)
	}

	// Who is thrown at comes to him.
	comes(who: number) {
		return who < RINGS && Option.exists(this.other(who), one => !one.kind.foe || one.weight < this.fighter.weight)
	}

	// Whether it can be thrown there now; with some slack, whether it still holds. It leaves behind the way there, or the
	// way from there to him.
	reaches(who: number, slack = 0) {
		if (who >= RINGS) return this.reachesRing(who - RINGS, this.here(), slack)
		return Option.exists(this.other(who), one =>
			one.kind.build === SENTINEL ? this.shoulder(one) : this.holds(one, slack) && this.leads(one)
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
		const far = here.distance(at)
		const act: Act = one.act
		if (one.dead || far > 9 || far < 1) return false
		const weight = act.name === 'weight'
		if (!weight && act.name !== 'rip') return false
		// Leave the flight and both ends of a network step inside the plant.
		const budget = 0.31 + far * 0.034
		if (act.t < (weight ? 0.95 : 1.32) || act.t + budget > (weight ? 1.94 : 2.51)) return false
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

	// A friend comes to his side and a light enemy to stand before him. To any other enemy he goes himself.
	private leads(one: Fighter) {
		if (!one.kind.foe) return this.besides(one)
		const here = this.here()
		const hook: Handling['hook'] = this.fighter.feel.hook
		const flat = larger(0.01, exactHypot(here.x - one.place.x, here.z - one.place.z))
		const x = (here.x - one.place.x) / flat
		const z = (here.z - one.place.z) / flat
		if (one.weight < this.fighter.weight) {
			return (
				this.lands(this.fighter.place, -x * hook.front, -z * hook.front) && this.passage.leads(one.place, this.goal)
			)
		}
		return Array.some(ROUND, turn => {
			const c = exactCos(turn)
			const s = exactSin(turn)
			return (
				this.lands(one.place, (x * c + z * s) * hook.arm, (z * c - x * s) * hook.arm) &&
				this.passage.leads(here, this.goal)
			)
		})
	}

	private ring(nth: number) {
		if (nth < FIELD_RINGS) return this.land.rings[nth]
		if (nth >= FIELD_RINGS + 128) return undefined
		return Option.getOrUndefined(this.land.country)?.hold(this.fighter.place.x, this.fighter.place.z, nth)
	}

	private reachesRing(nth: number, here: Vec, slack: number) {
		const ring = this.ring(nth)
		if (Predicate.isUndefined(ring)) return false
		this.goal.set(ring.to)
		const far = shoulderOf(here, this.spot).distance(ring.at)
		if (far <= ROPE.least || far > ROPE.ring + slack) return false
		this.passage.gather(here, ring.to)
		return (
			(ring.out.length() === 0 || (here.x - ring.at.x) * ring.out.x + (here.z - ring.at.z) * ring.out.z > 0.4) &&
			this.passage.sees(here, ring.at) &&
			this.passage.leads(here, ring.to)
		)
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

	fire(who: number) {
		this.coastTime = 0
		this.by = -1
		this.who = who
		this.since = 0
		this.tip = 0
		this.speed = 0
		this.out = false
		this.pulls = this.comes(who)
		this.vault = who < RINGS && Option.exists(this.other(who), one => one.kind.build === SENTINEL)
		if (this.vault) this.set(this.passage, this.goal)
		this.hold(who)
		this.fighter.ready = false
		const from = this.here()
		this.fighter.tell('hook', from.put(from.x, from.y + 1.4, from.z), 1)
		if (!this.pulls) {
			this.fighter.start('haul')
			if (this.fighter.alt > 0) this.lift()
		} else if (this.fighter.alt <= 0) {
			this.fighter.start('tug')
		}
	}

	// The rope goes to where the ring or somebody is.
	private hold(who: number) {
		const ring = this.ring(who - RINGS)
		const at = ring?.at ?? Option.getOrUndefined(this.other(who))?.hook.target
		if (Predicate.isNotUndefined(at)) this.at.set(at)
	}

	// It finds no hold, or loses it.
	private slip() {
		this.drop()
		this.fighter.tell('letgo', this.fighter.rig.arms[0].hand.at, 1)
	}

	drop() {
		this.vault = false
		this.pulls = false
		this.out = false
		this.who = -1
		this.by = -1
		this.limp = false
		this.coastTime = 0
	}

	// A neutral stick coasts through the vault instead of braking in mid-air.
	get coasts() {
		return this.coastTime > 0 && this.fighter.act.name === 'leap'
	}

	// On his feet: his arm goes with the rope while somebody comes, and what the flight did to his body fades.
	rest(dt: number) {
		this.coastTime = this.coasts ? larger(0, this.coastTime - dt) : 0
		const share = exactExp(-dt * 12)
		this.tilt.scale(share)
		this.tiltSpeed.scale(share)
		if (this.pulls) this.tug(dt)
		const holds = this.pulls && this.fighter.act.def.power === 0
		this.arm = holds ? 1 - (1 - this.arm) * exactExp(-dt * 48) : this.arm * exactExp(-dt * 16)
		if (this.arm < 0.001) this.arm = 0
	}

	private tug(dt: number) {
		this.since += dt
		this.tip = smaller(1, this.since / this.fighter.feel.hook.out)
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
		this.set(passage, to)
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

	private set(passage: Passage, to: Vec) {
		this.course.from.set(passage.from)
		this.course.bend.set(passage.bend)
		this.course.to.set(to)
		this.course.measure()
	}

	travel(dt: number) {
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
		this.tip = smaller(1, this.since / this.fighter.feel.hook.out)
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
		if (this.out) {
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
		if (this.flat >= 5) return exactAtan2(this.fighter.velocity.x, this.fighter.velocity.z)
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
		const c = exactCos(this.fighter.yaw)
		const s = exactSin(this.fighter.yaw)
		const x = this.at.x - this.fighter.place.x
		const y = this.at.y - this.fighter.place.y - this.fighter.alt - 1.2
		const z = this.at.z - this.fighter.place.z
		const on = x * s + z * c
		const side = x * c - z * s
		const share = this.out ? smooth(this.left, 0.6, 3.5) : 0
		return this.spot.put(
			clamp(exactAtan2(larger(on, 0), larger(y, 0.5)) * 0.8, -0.2, 1.15) * share + (1 - share) * 0.42,
			0,
			clamp(-exactAtan2(side, larger(y, 2)) * 0.7, -0.7, 0.7) * share
		)
	}

	// Off the ground, if the way that was shown is still free.
	private lift() {
		if (!this.vault && !this.reaches(this.who, ROPE.slack)) {
			this.slip()
			if (this.fighter.alt > 0) this.fighter.start('leap', {t: 0.3})
			else this.fighter.stop()
			return
		}
		this.out = true
		this.tip = 1
		if (!this.vault) this.set(this.passage, this.goal)
		const way = this.spot.difference(this.course.bend, this.course.from).unit()
		const v: Vec = this.fighter.velocity
		this.speed = clamp(v.x * way.x + this.fighter.vy * way.y + v.z * way.z, 0, this.zip(this.course.all))
		if (this.fighter.alt <= 0) {
			this.fighter.alt = 0.001
			this.fighter.tell('jump', this.fighter.place, 1)
		}
		this.fighter.tell('bite', this.at, 1)
	}

	// One step along the curve: evenly faster, evenly slower, and no faster than its tightest turn is comfortable.
	private advance(dt: number) {
		const hook: Handling['hook'] = this.fighter.feel.hook
		const carry = this.coastTime > 0 ? hook.launch : this.fighter.feel.run.sprint
		const endSpeed = this.fixed ? carry : hook.last
		this.speed = smaller(
			smaller(
				smaller(this.zip(this.course.all), Math.sqrt(hook.grows / larger(this.course.tight, 1e-6))),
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
		if (this.left <= 0 || (!this.vault && this.metEnemy())) this.arrive()
	}

	// A closing enemy may reach the end of the rope before we do. Only land early on safe footing.
	private metEnemy() {
		const foe = Option.getOrUndefined(this.hauled)
		if (
			Predicate.isUndefined(foe) ||
			this.fighter.alt > 0.4 ||
			this.fighter.place.distance(foe.place) > this.fighter.feel.hook.arm
		) {
			return false
		}
		this.passage.gather(this.fighter.place)
		return Option.isSome(this.passage.stands(this.fighter.place))
	}

	// Follow the rope out over the lip, with at most the same redirect as a running jump.
	private flow(options: {readonly launch: boolean}) {
		const hook: Handling['hook'] = this.fighter.feel.hook
		const jump: Handling['jump'] = this.fighter.feel.jump
		const run: Handling['run'] = this.fighter.feel.run
		const wish = exactHypot(this.fighter.want.x, this.fighter.want.z)
		const v = this.fighter.velocity
		const flight = this.flat > 0.2 ? exactAtan2(v.x, v.z) : this.fighter.yaw
		const turn =
			wish > this.fighter.feel.stick.goes ? wrap(exactAtan2(this.fighter.want.x, this.fighter.want.z) - flight) : 0
		const heading = flight + clamp(turn, -jump.redirect, jump.redirect)
		this.fighter.hurry = 1
		this.fighter.sprint = larger(this.fighter.sprint, run.longTo)
		const carry = options.launch ? clamp(this.speed, run.sprint, hook.launch) : run.sprint
		v.x = exactSin(heading) * carry
		v.z = exactCos(heading) * carry
	}

	private arrive() {
		const fighter: Fighter = this.fighter
		const hook: Handling['hook'] = fighter.feel.hook
		const launch = this.fixed && (this.coastTime > 0 || fighter.alt > 0.4)
		const opens = this.by >= 0 && fighter.kind.foe
		if (this.vault) fighter.velocity.put(0, 0, 0)
		else if (this.fixed) this.flow({launch})
		else if (Option.isSome(this.hauled)) fighter.velocity.put(0, 0, 0)
		else fighter.velocity.scale(hook.last / larger(hook.last, this.flat))
		fighter.gain.put(0, 0, 0)
		fighter.contact.trust(fighter.place)
		// Leave haul before releasing the rope, or the leap would be refused as a pending throw.
		if (launch) {
			fighter.leave(this.vault ? 1.4 : fighter.feel.jump.rise * hook.vault, 0.05)
			fighter.start('leap')
			fighter.tell('jump', fighter.place, 1)
		} else {
			fighter.vy = -hook.last
			fighter.touchdown()
		}
		fighter.ground.alight()
		this.drop()
		if (launch) this.coastTime = hook.coast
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
		const c = exactCos(this.fighter.yaw)
		const s = exactSin(this.fighter.yaw)
		const on = this.trail.x * s + this.trail.z * c
		const side = this.trail.x * c - this.trail.z * s
		for (const foot of this.fighter.feet.pair) {
			const hind = foot.index !== this.fighter.lead
			const long = hind ? 0.66 : 0.82
			foot.hang(dt, {
				ahead: on * long + (hind ? 0.16 : -0.08),
				drop: larger(hind ? 0.36 : 0.24, -this.trail.y * long),
				side: foot.side * 0.1 + side * long * 0.8,
				tilt: lerp(20, 52, clamp(-on)) - (hind ? 14 : 0),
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
		left.grip.put(
			left.grip.x + (left.origin.x + to.x * far - left.grip.x) * this.arm,
			left.grip.y + (left.origin.y + to.y * far - left.grip.y) * this.arm,
			left.grip.z + (left.origin.z + to.z * far - left.grip.z) * this.arm
		)
		for (const arm of this.fighter.rig.arms) arm.reachOut()
	}

	keep(tape: Tape) {
		this.arm = tape.num(this.arm)
		this.by = tape.num(this.by)
		this.coastTime = tape.num(this.coastTime)
		this.since = tape.num(this.since)
		this.speed = tape.num(this.speed)
		this.tip = tape.num(this.tip)
		this.who = tape.num(this.who)
		this.vault = tape.flag({on: this.vault})
		this.limp = tape.flag({on: this.limp})
		this.out = tape.flag({on: this.out})
		this.pulls = tape.flag({on: this.pulls})
		for (const vec of [this.at, this.tilt, this.tiltSpeed, this.trail, this.trailSpeed]) tape.vec(vec)
		this.course.keep(tape)
	}
}
