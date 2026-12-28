// The hook: a rope that draws him up onto a roof or to an enemy. Held to the end he comes up onto the edge; let go before,
// he flies on past it, flat and a little further, always the way to what he took.
import {Array, Function, Number, Option, pipe} from 'effect'

import type {Act} from './act.ts'
import {Course} from './course.ts'
import {exactAtan2, exactCos, exactExp, exactHypot, exactSin} from './exact.ts'
import type {Fighter} from './fighter.ts'
import type {Land} from './land.ts'
import {atNum, clamp, isFiniteNumber, larger, lerp, smaller, smooth, wrap} from './math.ts'
import type {Pose} from './motion.ts'
import {Roofs, bare, edgeOf, halfOf} from './roofs.ts'
import type {Hold} from './roofs.ts'
import type {Solid} from './solid.ts'
import type {Tape} from './tape.ts'
import {Vec} from './vector.ts'
import type {ActorInput} from './wire.ts'

// Seconds in which a thumb that leaves again only tapped.
const TAP = 0.18
// Seconds until the hook bites and he leaves the ground.
const OUT = 0.045
// Seconds it is tried again when something came between.
const LATE = 0.12
// Metres a second at the start.
const FIRST = 22
// Metres a second when he stands.
const LAST = 5
// Metres a second he keeps when he jumps out of it.
const FREE = 17
// Metres a second he falls at most.
const FASTEST = 24
// Metres a second at an enemy.
const MEETS = 13
// Metres a second squared until he is as fast as at the start.
const JERK = 420
// Metres a second squared while it pulls.
const GROWS = 32
// Metres a second squared over the edge.
const BRAKE = 140
// Metres a second squared of the fall after it.
const DOWN = 17
// By this share the stick changes how far it goes.
const MORE = 0.25
// Metres a second the stick moves the place he comes down.
const LEAN = 2.5
// Metres a second he may come down with when thrown.
const THROWN = 12
// Seconds of a run that already make it a sprint.
const SPRINT = 1.5
// Metres of an arm and a blade, which he stops before an enemy.
const ARM = 2.3
// Metres past the edge he comes down on the roof he hangs on.
const OWN = [5.5, 5, 4.5, 4, 3.5, 3] as const
// Metres past the edge he comes down on the next one behind it.
const NEXT = [3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10] as const
// Metres past the edge if neither goes.
const AT_LAST = [2.5, 2, 1.5, 1, 0.8] as const
const SIXTHS = [1, 2, 3, 4, 5] as const
const TURNS = [1, 0.6, 0.3] as const
// Which of the places past the edge are asked for.
const ON = {any: 0, next: 2, own: 1} as const
// Metres at which an enemy can be taken.
const PREY = {far: 18, near: 3.6} as const
// Let go, the stick bends the way by this much.
const FAN = 14 * (Math.PI / 180)
const SIXTEENTHS = Array.makeBy(16, index => (index * Math.PI) / 8)
// How much further or nearer than it wants, one after the other.
const TRIES = Array.makeBy(14, nth => (nth % 2 === 1 ? 1 : -1) * Math.floor(Number.increment(nth) / 2) * 0.4)
const FIFTHS = Array.scan(Array.range(1, 7), 0.4, sum => sum + 0.2)
const STEPS = Array.scan(Array.range(1, 13), 0.2, sum => sum + 0.2)

// The place he lands on goes as whole sixty-fourths of a metre.
export function onGrid(value: number) {
	return Math.floor(value * 64 + 0.5) / 64
}

// The place that was told is on top of it.
function isOn(solid: Solid, to: Vec) {
	if (bare(solid) || !(Math.abs(solid.y1 - to.y) <= (Option.isSome(solid.eave) ? 1 : 0.01))) return false
	const [right] = solid.axes
	const [wide, deep] = halfOf(solid)
	const x = to.x - solid.centre.x
	const z = to.z - solid.centre.z
	return Math.abs(x * right.x + z * right.z) <= wide && Math.abs(z * right.x - x * right.z) <= deep
}

// The stick makes it no longer or shorter than by its share.
function isNear(far: number, wanted: number) {
	return Number.between(far, {maximum: wanted * (1 + MORE), minimum: wanted * (1 - MORE)})
}

type Landing = {readonly at: Vec; readonly far: number}

export class Hook {
	// How far the left arm has gone to the rope, and how far the hook has flown.
	arm = 0
	tip = 0
	// Where it bites.
	readonly at = new Vec()
	readonly course = new Course()
	// The enemy it is thrown at, -1 for a roof.
	who = -1

	// Bent once by a dash.
	private bent = false
	// The way out of the edge.
	private readonly edge = new Vec()
	private far = 0
	private readonly fighter: Fighter
	private readonly foe: (slot: number) => Option.Option<Fighter>
	private held = false
	// He has jumped out of it.
	private jumped = false
	private readonly land: Land
	// How fast he may come down where he is thrown.
	private last = 0
	// It has him: he is off the ground.
	private out = false
	readonly roofs: Roofs
	private safe = false
	private readonly safeAt = new Vec()
	private since = 0
	private speed = 0
	// Where he threw it from, and which way.
	private readonly start = new Vec()
	private readonly tilt = new Vec()
	private readonly tiltSpeed = new Vec()
	private thrown = false
	// Which way the legs hang.
	private readonly trail = new Vec(0, -1, 0)
	private readonly trailSpeed = new Vec()
	private way = 0

	private readonly from = new Vec()
	private readonly place = new Vec()
	private readonly spot = new Vec()
	private readonly wished = new Vec()

	constructor(fighter: Fighter, land: Land, foe: (slot: number) => Option.Option<Fighter>) {
		this.fighter = fighter
		this.foe = foe
		this.land = land
		this.roofs = new Roofs(land)
	}

	// Shared by the chalk under the thumb and the pilot accepting the throw.
	get available() {
		return (
			!this.fighter.dead &&
			!this.fighter.act.def.lying &&
			this.fighter.act.name !== 'hurt' &&
			!(this.fighter.act.on && this.fighter.alt <= 0 && this.fighter.slow > 0.03)
		)
	}

	get flying() {
		return this.fighter.alt > 0 && this.fighter.act.flies
	}

	get landing() {
		return this.flying && this.out && !this.jumped && this.left > 1 ? Option.some(this.course.to) : Option.none<Vec>()
	}
	private get left() {
		return this.course.left
	}

	private get thrownAt() {
		return Option.filter(this.foe(this.who), foe => !foe.dead)
	}

	// On its way to one of them, whom he is not turned away from.
	get hauled() {
		return this.fighter.act.hauls && this.who >= 0 ? this.thrownAt : Option.none<Fighter>()
	}

	// The hook has not bitten yet: nothing makes him leap.
	get waits() {
		return this.fighter.act.hauls && !this.out && this.since < OUT
	}

	private here() {
		return this.from.put(this.fighter.place.x, this.fighter.place.y + this.fighter.alt, this.fighter.place.z)
	}

	private gather() {
		this.roofs.gather(this.fighter.place.x, this.fighter.place.z)
	}

	// The place that was told, if it can be taken from where he is now.
	told(input: ActorInput) {
		this.gather()
		if (input.who >= 0) return this.prey(input.who, {skip: false})
		// Adjacent roofs can overlap at the same height. A destination and
		// side identify the first one with an actual route, not the first box.
		for (const solid of this.roofs.close) {
			if (isOn(solid, input.to)) {
				const hold = edgeOf(solid, input.side, input.to)
				if (this.fits(hold)) return Option.some(hold)
			}
		}
		return Option.none<Hold>()
	}

	still(hold: Hold) {
		this.gather()
		return hold.who < 0 ? this.fits(hold) : Option.isSome(this.prey(hold.who, {skip: false}))
	}

	private fits(hold: Hold) {
		const here = this.here()
		const over = !this.roofs.sees(here, hold)
		if ((over && this.fighter.alt > 0) || !this.roofs.inReach(here, hold.at, {over})) return false
		return this.roofs.isGood(hold.to, this.roofs.close, Option.some(hold)) && this.roofs.plan(here, hold, {over})
	}

	prey(slot: number, options: {readonly skip: boolean}) {
		return Option.flatMap(this.foe(slot), foe => {
			const hold = {
				at: new Vec().set(foe.rig.chest.at),
				out: new Vec(),
				side: 0,
				to: new Vec(),
				who: slot
			} satisfies Hold
			return this.catches(foe) && this.roofs.sees(this.here(), hold) && this.reaches(foe, hold.to, options)
				? Option.some<Hold>(hold)
				: Option.none<Hold>()
		})
	}

	catches(foe: Fighter) {
		const far = exactHypot(
			foe.place.x - this.fighter.place.x,
			foe.place.z - this.fighter.place.z,
			foe.place.y + foe.alt - (this.fighter.place.y + this.fighter.alt)
		)
		return !foe.dead && foe.alt <= 0 && far < PREY.far && far > PREY.near
	}

	// Before the enemy, on his own ground, an arm and a blade away.
	private reaches(foe: Fighter, to: Vec, options: {readonly skip: boolean}) {
		const x = this.fighter.place.x - foe.place.x
		const z = this.fighter.place.z - foe.place.z
		const flat = exactHypot(x, z)
		const length = flat === 0 ? 1 : flat
		const tx = foe.place.x + (x / length) * ARM
		const tz = foe.place.z + (z / length) * ARM
		to.put(tx, this.land.floor(tx, tz, foe.place.y + 0.5), tz)
		return (
			Math.abs(to.y - foe.place.y) <= 0.5 &&
			this.land.returns(to) &&
			(options.skip || this.roofs.straight(this.here(), to, 0.7))
		)
	}

	// The thumb lands: what was shown is what is taken, nothing is looked for again.
	fire(hold: Hold) {
		this.fighter.start('haul')
		this.gather()
		this.at.set(hold.at)
		this.course.to.set(hold.to)
		this.edge.set(hold.out)
		this.who = hold.who
		this.since = 0
		this.course.done = 0
		this.speed = 0
		this.tip = 0
		this.held = true
		this.out = false
		this.safe = false
		this.fighter.ready = false
		this.thrown = this.fighter.alt > 0
		this.jumped = false
		this.bent = false
		this.start.set(this.fighter.place)
		const x = hold.to.x - this.fighter.place.x
		const z = hold.to.z - this.fighter.place.z
		this.way = exactHypot(x, z) > 0.5 ? exactAtan2(x, z) : exactAtan2(-this.edge.x, -this.edge.z)
		const from = this.here()
		this.fighter.tell('hook', from.put(from.x, from.y + 1.4, from.z), 1)
		if (this.thrown) this.lift()
	}

	// The thumb leaves. A tap lands on the sign; only a longer hold throws him past it.
	drop() {
		if (!this.held) return
		this.held = false
		if (!this.fighter.act.hauls || this.who >= 0) return
		if (this.since >= TAP) this.fling(Option.none())
	}

	// A dash in the flight does not leave it: it bends it once, as far as the stick may. The way it goes, if it does leave.
	dash(turn: number) {
		if (!this.flying || this.who >= 0) return Option.some(turn)
		const way = this.fighter.yaw + turn
		if (this.jumped) return Option.some(wrap(this.fan(way) - this.fighter.yaw))
		if (!this.bent && this.out) {
			this.bent = true
			this.held = false
			this.fling(Option.some(way))
		}
		return Option.none<number>()
	}

	private get flat() {
		return exactHypot(this.fighter.velocity.x, this.fighter.velocity.z)
	}

	private get heading() {
		return exactAtan2(this.fighter.velocity.x, this.fighter.velocity.z)
	}

	// On the way he is going, close over the edge and further: onto the roof he hangs on if it is deep enough, else the next
	// one straight behind it, else as far back on his own as it goes. The stick, or a dash, bends that a little.
	private fling(dash: Option.Option<number>) {
		if (!this.out) return
		this.gather()
		const on = this.flat > 1 ? this.fan(this.heading) : this.way
		pipe(
			[on, this.way],
			Array.findFirst(way => this.beyond(way)),
			Option.map(best => Option.getOrElse(this.bend(on, best, dash), Function.constant(best))),
			Option.map(best => {
				this.goTo(best.at)
			})
		)
		this.last = this.room()
		this.far = this.farFrom(this.course.to)
		this.thrown = true
		this.fighter.start('fling')
		this.fighter.tell('letgo', this.fighter.rig.arms[0].hand.at, 1)
	}

	private farFrom(place: Vec) {
		return exactHypot(place.x - this.start.x, place.z - this.start.z)
	}

	private goTo(to: Vec) {
		this.roofs.plan(this.here(), this.holdOf(to), {over: false})
		this.course.from.set(this.roofs.start)
		this.course.bend.set(this.roofs.bend)
		this.course.to.set(to)
		this.course.measure()
	}

	private holdOf(to: Vec) {
		return {at: this.at, out: this.edge, side: 0, to, who: this.who} satisfies Hold
	}

	private beyond(way: number) {
		return Option.flatMap(this.brink(way), edge =>
			pipe(
				this.first(way, edge, {list: OWN, on: ON.own}),
				Option.orElse(() => this.first(way, edge, {list: NEXT, on: ON.next})),
				Option.orElse(() => this.first(way, edge, {list: AT_LAST, on: ON.own}))
			)
		)
	}

	private bend(on: number, best: Landing, dash: Option.Option<number>) {
		if (Option.isNone(dash) && exactHypot(this.fighter.want.x, this.fighter.want.z) <= 0.3) {
			return Option.none<Landing>()
		}
		const turn = wrap(Option.getOrElse(dash, () => exactAtan2(this.fighter.want.x, this.fighter.want.z)) - on)
		const goal = best.far * (1 + MORE * exactCos(turn))
		return Array.findFirst(TURNS, share => {
			const way = this.fan(on + FAN * exactSin(turn) * share)
			return Option.flatMap(this.brink(way), edge =>
				Array.findFirst(TRIES, by => {
					const far = goal + by
					if (far < edge + 0.8 || !isNear(far, best.far)) {
						return Option.none<Landing>()
					}
					return this.first(way, edge, {list: [far - edge], on: ON.any})
				})
			)
		})
	}

	// Within the fan.
	private fan(way: number) {
		return this.way + clamp(wrap(way - this.way), -FAN, FAN)
	}

	// Seen from where he threw: in the fan, and never short of what he took.
	private fanned(x: number, z: number) {
		const dx = x - this.start.x
		const dz = z - this.start.z
		const far = exactHypot(dx, dz)
		return far < 1 || (far >= this.farFrom(this.at) && Math.abs(wrap(exactAtan2(dx, dz) - this.way)) <= FAN)
	}

	// Metres to the edge that way; none along it, not over it.
	private brink(way: number) {
		const off = (this.fighter.place.x - this.at.x) * this.edge.x + (this.fighter.place.z - this.at.z) * this.edge.z
		const over = -exactSin(way) * this.edge.x - exactCos(way) * this.edge.z
		if (off <= 0) return Option.some(0)
		return over < 0.15 ? Option.none<number>() : Option.some(off / over)
	}

	// The first of these places past the edge with room to stand and a free way there.
	private first(way: number, edge: number, places: {readonly list: readonly number[]; readonly on: number}) {
		return Array.findFirst(places.list, by => {
			const far = edge + by
			const x = this.fighter.place.x + exactSin(way) * far
			const z = this.fighter.place.z + exactCos(way) * far
			const to = new Vec(x, this.land.floor(x, z, this.at.y + 1.2), z)
			if (to.y < this.at.y - 4.5 || !this.fanned(x, z) || !this.isRoof(to)) return Option.none<Landing>()
			if (places.on !== ON.any && this.isSame(to) !== (places.on === ON.own)) return Option.none<Landing>()
			return this.roofs.plan(this.here(), this.holdOf(to), {over: false})
				? Option.some<Landing>({at: to, far})
				: Option.none<Landing>()
		})
	}

	// It is the roof he hangs on, all the way there.
	private isSame(to: Vec) {
		const from: Vec = this.course.to
		return (
			Math.abs(to.y - this.at.y) < 0.3 &&
			Array.every(
				SIXTHS,
				nth =>
					Math.abs(
						this.land.floor(from.x + ((to.x - from.x) * nth) / 6, from.z + ((to.z - from.z) * nth) / 6, to.y + 0.5) -
							to.y
					) < 0.5
			)
		)
	}

	// How fast he may come down and still stop before the roof ends.
	private room() {
		const from: Vec = this.course.to
		const x = from.x - this.course.bend.x
		const z = from.z - this.course.bend.z
		const flat = exactHypot(x, z)
		const length = flat === 0 ? 1 : flat
		const free = Array.takeWhile(
			FIFTHS,
			by =>
				by < 1.6 &&
				Math.abs(this.land.floor(from.x + (x / length) * by, from.z + (z / length) * by, from.y + 0.3) - from.y) < 0.3
		)
		return clamp((atNum(FIFTHS, free.length) - 0.4) * 10, 3.5, THROWN)
	}

	// A roof, or the low top he hangs on, never the street.
	private isRoof(to: Vec) {
		return (
			Math.abs(this.land.floor(to.x, to.z, to.y + 0.3) - to.y) < 0.3 &&
			(!this.land.street(to.x, to.z, to.y) || Math.abs(to.y - this.at.y) < 0.3) &&
			this.roofs.isGood(to) &&
			this.stands(to.x, to.z, {passes: false, top: to.y + 0.3})
		)
	}

	// Room to stand on whatever is there under a height, and to pass there at that height.
	private stands(x: number, z: number, options: {readonly passes: boolean; readonly top: number}) {
		const floor = this.land.floor(x, z, options.top)
		if (!isFiniteNumber(floor)) return false
		const was: number = this.fighter.place.y
		this.fighter.place.y = floor
		const free =
			this.fighter.contact.roomy(x, z, 0) && (!options.passes || this.fighter.contact.roomy(x, z, options.top - floor))
		this.fighter.place.y = was
		return free
	}

	// The stick moves the place he comes down, inside the same fan and only on such a roof.
	private lean(dt: number) {
		const wish = exactHypot(this.fighter.want.x, this.fighter.want.z)
		if (wish < 0.3 || this.left < 1.5) return
		const to = this.spot.put(
			this.course.to.x + (this.fighter.want.x / wish) * LEAN * dt,
			this.course.to.y,
			this.course.to.z + (this.fighter.want.z / wish) * LEAN * dt
		)
		if (!isNear(this.farFrom(to), this.far) || !this.fanned(to.x, to.z)) return
		if (this.isRoof(to) && this.roofs.bends(this.course.from, this.course.bend, to)) this.course.moveEnd(to.x, to.z)
	}

	// A jump out of the flight: off the rope, up, and on the way he was going.
	kick() {
		const flat = this.flat
		const way = this.fan(flat > 1 ? this.heading : this.way)
		const speed = larger(6, flat * smaller(1, THROWN / (flat === 0 ? 1 : flat)))
		this.fighter.velocity.x = exactSin(way) * speed
		this.fighter.velocity.z = exactCos(way) * speed
		if (!this.fighter.act.hauls && this.jumped) return
		this.fighter.vy = clamp(this.fighter.vy, 0, 9) * 0.5 + 7
		this.thrown = true
		this.fighter.start('fling')
		this.jumped = true
		this.fighter.tell('jump', this.fighter.place, 1)
	}

	// Without it: what it did to his body fades.
	rest(dt: number) {
		const share = exactExp(-dt * 12)
		this.tilt.scale(share)
		this.tiltSpeed.scale(share)
		this.arm *= exactExp(-dt * 16)
		if (this.arm < 0.001) this.arm = 0
		this.held = false
	}

	travel(dt: number) {
		const act: Act = this.fighter.act
		act.t += dt
		this.since += dt
		this.fighter.hang(dt)
		this.tip = smaller(1, this.since / OUT)
		const stretched = act.hauls || !(this.fighter.vy < 0 && this.fighter.alt < 1.4)
		this.arm += ((stretched ? 1 : 0) - this.arm) * (1 - exactExp(-dt * (act.hauls ? 48 : 14)))
		const x: number = this.fighter.velocity.x
		const y: number = this.fighter.vy
		const z: number = this.fighter.velocity.z
		this.move(act, dt)
		if (!this.fighter.act.flies) return
		this.trailBehind(act, dt, this.wished.put(x, y, z))
		this.face(act, dt)
		this.right(act, dt)
	}

	private move(act: Act, dt: number) {
		if (!this.out || this.jumped) {
			this.loose(act, dt)
			return
		}
		if (!this.fighter.act.hauls) this.lean(dt)
		this.pull(dt)
	}

	// Not on the rope: before it bites, and when he has jumped out of it.
	private loose(act: Act, dt: number) {
		if (this.jumped || this.fighter.alt > 0) this.air(dt)
		else this.run(act, dt)
		if (this.fighter.act !== act || this.out || !act.hauls) return
		if (this.thrown || this.since >= OUT) this.lift()
	}

	// Until it bites he slows down on the ground.
	private run(act: Act, dt: number) {
		const time: number = act.t
		const x: number = this.fighter.want.x
		const z: number = this.fighter.want.z
		this.fighter.act.t = time - dt
		this.fighter.want.put(0, 0, 0)
		this.fighter.travel(dt)
		this.fighter.want.put(x, 0, z)
		if (this.fighter.act === act) this.fighter.act.t = time
	}

	// What hangs from him feels the pull: legs and trunk swing the other way.
	private trailBehind(act: Act, dt: number, was: Vec) {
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
		if (this.out && act.hauls) {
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

	private facing(act: Act) {
		if (!act.hauls || this.flat >= 5) return this.flat > 1.5 ? this.heading : this.fighter.yaw
		if (this.edge.x !== 0 || this.edge.z !== 0) return exactAtan2(-this.edge.x, -this.edge.z)
		return exactAtan2(this.at.x - this.fighter.place.x, this.at.z - this.fighter.place.z)
	}

	private face(act: Act, dt: number) {
		const off = wrap(this.facing(act) - this.fighter.yaw)
		this.fighter.yawSpeed += (clamp(off * 13, -13, 13) - this.fighter.yawSpeed) * (1 - exactExp(-dt * 26))
		this.fighter.yaw += this.fighter.yawSpeed * dt
		this.fighter.base = this.fighter.yaw
	}

	// The trunk lies along the rope while it pulls, and rights itself over the edge.
	private right(act: Act, dt: number) {
		const to = this.spot.put(this.flownTilt, 0, 0)
		if (act.hauls) this.alongRope(to)
		this.tiltSpeed.x += ((to.x - this.tilt.x) * 230 - this.tiltSpeed.x * 22) * dt
		this.tiltSpeed.z += ((to.z - this.tilt.z) * 230 - this.tiltSpeed.z * 22) * dt
		this.tilt.add(this.tiltSpeed, dt)
	}

	private get flownTilt() {
		if (this.jumped) return clamp(0.12 + this.flat * 0.022 - this.fighter.vy * 0.012, -0.1, 0.7)
		return lerp(0.12, 1.2, smooth(this.left, 0.5, 3))
	}

	private alongRope(to: Vec) {
		const c = exactCos(this.fighter.yaw)
		const s = exactSin(this.fighter.yaw)
		const x = this.at.x - this.fighter.place.x
		const y = this.at.y - this.fighter.place.y - this.fighter.alt - 1.2
		const z = this.at.z - this.fighter.place.z
		const on = x * s + z * c
		const side = x * c - z * s
		const share = this.out ? smooth(this.left, 0.6, 3.5) : 0
		to.put(
			clamp(exactAtan2(larger(on, 0), larger(y, 0.5)) * 0.8, -0.2, 1.15) * share + (1 - share) * 0.42,
			0,
			clamp(-exactAtan2(side, larger(y, 2)) * 0.7, -0.7, 0.7) * share
		)
	}

	// Something came between since he threw: it is tried again for a moment.
	private miss() {
		if (this.since < OUT + LATE) {
			this.out = false
			return
		}
		this.fighter.start('leap')
		if (this.fighter.alt <= 0) this.fighter.stop()
	}

	private isFree(to: Vec) {
		return this.who < 0
			? this.roofs.plan(this.here(), this.holdOf(to), {over: false})
			: Option.exists(this.thrownAt, foe => this.reaches(foe, to, {skip: false}))
	}

	// Off the ground.
	private lift() {
		this.out = true
		this.gather()
		this.spot.set(this.course.to)
		if (!this.isFree(this.spot)) {
			this.miss()
			return
		}
		this.course.to.set(this.spot)
		this.course.from.set(this.roofs.start)
		this.course.bend.set(this.roofs.bend)
		this.course.measure()
		const way = this.spot.difference(this.roofs.bend, this.roofs.start)
		const long = way.length()
		const v: Vec = this.fighter.velocity
		const on = (v.x * way.x + this.fighter.vy * way.y + v.z * way.z) / (long === 0 ? 1 : long)
		this.speed = clamp(on, 6, FIRST)
		if (this.fighter.alt <= 0) {
			this.fighter.alt = 0.001
			this.fighter.vy = 4
			this.fighter.tell('jump', this.fighter.place, 1)
		}
		this.fighter.tell('bite', this.at, 1)
	}

	// Along the curve, faster and faster, and over the edge onto his feet.
	private pull(dt: number) {
		const flung = this.fighter.act.hauls ? LAST : this.last
		const last = this.who >= 0 ? MEETS : flung
		const v: Vec = this.fighter.velocity
		this.speed = smaller(
			this.speed < FIRST ? this.speed + JERK * dt : this.speed + GROWS * dt,
			Math.sqrt(last * last + 2 * BRAKE * larger(0, this.left))
		)
		this.course.done += this.speed * dt
		const to = this.course.here(this.place)
		v.x = (to.x - this.fighter.place.x) / dt
		v.z = (to.z - this.fighter.place.z) / dt
		this.fighter.vy = (to.y - (this.fighter.place.y + this.fighter.alt)) / dt
		this.fighter.ground.hang(to)
		if (this.course.done >= this.course.all) this.arrive(last)
	}

	// There: on his feet, still running, as fast as he sprints if the thumb is still on.
	private arrive(last: number) {
		const v: Vec = this.fighter.velocity
		const flat: number = this.flat
		const length = flat === 0 ? 1 : flat
		const go = this.who >= 0 ? THROWN : last
		v.x = (v.x / length) * go
		v.z = (v.z / length) * go
		this.fighter.gain.put(0, 0, 0)
		this.fighter.contact.trust(this.fighter.place)
		this.fighter.vy = -3
		this.fighter.alt = 0
		this.fighter.touchdown()
		if (this.who >= 0) {
			this.held = false
			if (Option.exists(this.thrownAt, foe => foe === this.fighter.foe)) this.fighter.fallOn()
			return
		}
		this.fighter.ground.alight()
		this.fighter.sprint = SPRINT
	}

	// Jumped out of it: through the air on his own, nothing steers him.
	private air(dt: number) {
		const v = this.fighter.velocity
		const flat = this.flat
		this.fighter.vy = larger(this.fighter.vy - DOWN * dt, -FASTEST)
		const share = (larger(0, flat - FREE) * 5 * dt) / (flat === 0 ? 1 : flat)
		v.x -= v.x * share
		v.z -= v.z * share
		this.fighter.alt += this.fighter.vy * dt
		if (this.fighter.alt <= 0) {
			this.fighter.touchdown()
			if (!this.fighter.act.flies) return
		}
		this.pass(dt)
	}

	// What stands on the ground far below does not hold him back. But where he would come down in a gap too narrow to stand
	// in, he comes down beside it.
	private pass(dt: number) {
		const hauls = this.fighter.act.hauls
		this.from.set(this.fighter.place)
		if (!hauls) this.beside()
		this.fighter.place.x += this.fighter.velocity.x * dt
		this.fighter.place.z += this.fighter.velocity.z * dt
		const vy: number = this.fighter.vy
		if (this.fighter.alt > 1.6 || hauls) {
			this.fighter.contact.trust(this.fighter.place)
			this.fighter.vy = 1
		} else if (this.safe) {
			this.fighter.contact.trust(this.safeAt)
		}
		this.fighter.contact.block(dt)
		this.fighter.vy = vy
		this.fighter.ground.walk(dt, this.from)
	}

	private beside() {
		const v = this.fighter.velocity
		const vy: number = this.fighter.vy
		const top = this.fighter.place.y + this.fighter.alt
		const time = (vy + Math.sqrt(vy * vy + 2 * DOWN * this.fighter.alt)) / DOWN
		if (vy > 0 || time > 0.4) {
			this.safe = false
			return
		}
		this.fighter.contact.look()
		const x = this.fighter.place.x + v.x * time
		const z = this.fighter.place.z + v.z * time
		if (this.stands(x, z, {passes: false, top})) {
			this.safe = false
			return
		}
		if (!this.safe) this.seek(top)
		if (!this.safe) return
		const dx = this.safeAt.x - this.fighter.place.x
		const dz = this.safeAt.z - this.fighter.place.z
		const far = exactHypot(dx, dz)
		const speed = smaller(THROWN, far / larger(time, 0.02))
		v.x = (dx / (far === 0 ? 1 : far)) * speed
		v.z = (dz / (far === 0 ? 1 : far)) * speed
	}

	private seek(top: number) {
		const x: number = this.fighter.place.x
		const z: number = this.fighter.place.z
		for (const far of STEPS) {
			for (const angle of SIXTEENTHS) {
				const sx = x + exactSin(angle) * far
				const sz = z + exactCos(angle) * far
				if (
					this.stands(sx, sz, {passes: true, top}) &&
					this.fighter.contact.roomy((sx + x) / 2, (sz + z) / 2, this.fighter.alt)
				) {
					this.safe = true
					this.safeAt.put(sx, 0, sz)
					return
				}
			}
		}
	}

	// Its first moment belongs to the ground.
	holdsDown() {
		return this.fighter.act.hauls && !this.out
	}

	over() {
		this.thrown = false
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
		const far = this.jumped ? smooth(this.fighter.alt, 0.2, 1.6) : smooth(this.left, 0.3, 2.4)
		const near = this.fighter.act.hauls ? 0 : 1 - far
		const down = this.fighter.vy < 0 ? near : 0
		for (const foot of this.fighter.feet.pair) {
			const hind = foot.index !== this.fighter.lead
			const long = hind ? 0.66 : 0.82
			const wide = (hind ? 0.16 : -0.08) * (1 - down)
			const turn = lerp(20, 62, clamp(-on)) - (hind ? 14 : 0)
			foot.hang(dt, {
				ahead: lerp(on * long + wide, hind ? 0.1 : -0.12, down),
				drop: lerp(larger(0.08, -this.trail.y * long), 0.82, down),
				side: foot.side * 0.1 + side * long * 0.8,
				tilt: lerp(turn, 6, down),
				yaw: this.fighter.yaw
			})
		}
	}

	// Where the left palm holds the rope: on the way to the hook, as far as the arm goes. Thrown it is stretched out before
	// him, and a wing when he lands.
	hand() {
		if (this.arm <= 0.001) return
		const [left] = this.fighter.rig.arms
		const size = this.fighter.rig.build
		const to = this.spot.difference(this.at, left.origin)
		if (this.fighter.act.flung) this.wing(to)
		const long = to.length()
		const length = long === 0 ? 1 : long
		const far = (size.arm + size.fore) * 0.93 + size.hand
		left.grip.put(
			left.grip.x + (left.origin.x + (to.x / length) * far - left.grip.x) * this.arm,
			left.grip.y + (left.origin.y + (to.y / length) * far - left.grip.y) * this.arm,
			left.grip.z + (left.origin.z + (to.z / length) * far - left.grip.z) * this.arm
		)
		for (const arm of this.fighter.rig.arms) arm.reachOut()
	}

	private wing(to: Vec) {
		const c = exactCos(this.fighter.yaw)
		const s = exactSin(this.fighter.yaw)
		const share = this.jumped ? 1 : 1 - smooth(this.left, 0.8, 2.6)
		const side = lerp(-0.2, -0.75, share)
		const on = lerp(1, 0.1, share)
		to.put(side * -c + on * s, lerp(0.25, 0.3, share), side * s + on * c)
	}

	keep(tape: Tape) {
		this.arm = tape.num(this.arm)
		this.far = tape.num(this.far)
		this.last = tape.num(this.last)
		this.since = tape.num(this.since)
		this.speed = tape.num(this.speed)
		this.tip = tape.num(this.tip)
		this.way = tape.num(this.way)
		this.who = tape.num(this.who)
		this.bent = tape.flag({on: this.bent})
		this.held = tape.flag({on: this.held})
		this.jumped = tape.flag({on: this.jumped})
		this.out = tape.flag({on: this.out})
		this.safe = tape.flag({on: this.safe})
		this.thrown = tape.flag({on: this.thrown})
		for (const vec of [this.at, this.edge, this.safeAt, this.start, this.tilt, this.tiltSpeed, this.trail]) {
			tape.vec(vec)
		}
		tape.vec(this.trailSpeed)
		this.course.keep(tape)
		this.roofs.keep(tape)
	}
}
