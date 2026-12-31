// The ground under a body. `place.y` is the floor under him, `alt` how far above it his feet are.
import {Array, Number, Option, Predicate} from 'effect'

import type {Body} from './body.ts'
import type {Contact} from './contact.ts'
import {exactAtan2, exactCos, exactExp, exactHypot, exactSin} from './exact.ts'
import type {Foot} from './foot.ts'
import type {Handling} from './handling.ts'
import type {Land} from './land.ts'
import {clamp, isFiniteNumber, larger, lerp, smaller, smooth} from './math.ts'
import {Way} from './solid.ts'
import type {Tape} from './tape.ts'
import {Quat, Vec} from './vector.ts'

const DEEP = 40
// Metres from where he went in to where he last stood well, beyond which another bank is nearer.
const NEAR = 4
// Metres he walks after that until a thumb still held may take him over a bank again.
const CAUTIOUS = 4
const THRICE = [0, 1, 2] as const
const TRIES = [0, 1, 2, 3] as const
const AHEAD = [1, 2, 3, 4] as const
const BACK = [1, 2, 3, 4, 5] as const
// The ways along a bank, from the one that turns him least.
const ALONG = [0.35, -0.35, 0.7, -0.7, 1.05, -1.05, 1.4, -1.4] as const
const NUDGES = [0.03, 0.06, 0.09, 0.12, 0.15, 0.18, 0.21, 0.24] as const
// Where the slope under him is felt.
const WAYS = [
	[0, 1],
	[0.8660254, 0.5],
	[0.8660254, -0.5]
] as const
const SPOTS = Array.flatMap([0.28, 0.56, 0.85], radius =>
	Array.map(WAYS, way => ({radius, x: way[0] * radius, z: way[1] * radius}))
)
const CLOCK = Array.makeBy(12, index => (index * Math.PI) / 6)
// Round a place, ever further out.
const ROUND = Array.flatMap(Array.range(0, 19), n =>
	Array.makeBy(16, k => {
		const far = 0.65 + n * 0.55 + larger(0, n - 9) ** 2 * 0.25
		return {x: far * exactCos(k * 0.3927), z: far * exactSin(k * 0.3927)}
	})
)
const LIFTS = Array.range(0, 899)

// How far a foot has to move until it stands well, or as far as it may.
function firstNudge(stands: (by: number) => boolean) {
	for (const by of NUDGES) if (stands(by)) return by
	return 0.24
}

type Turned = {readonly c: number; readonly s: number; readonly toe: number}

// How a height rises along x and z, from pairs of places round him, and the mean height there.
class Fit {
	count = 0
	private sum = 0
	private weight = 0
	private xh = 0
	private xx = 0
	private xz = 0
	private zh = 0
	private zz = 0

	start(least: number, height: number) {
		this.count = 0
		this.sum = height
		this.weight = 1
		this.xh = 0
		this.xx = least
		this.xz = 0
		this.zh = 0
		this.zz = least
	}

	add(x: number, z: number, height: number) {
		this.count += 1
		this.xh += x * height
		this.xx += x * x
		this.xz += x * z
		this.zh += z * height
		this.zz += z * z
	}

	level(pair: number, weight: number) {
		this.sum += pair * weight
		this.weight += 2 * weight
	}

	mean() {
		return this.sum / this.weight
	}

	solve(out: Vec) {
		const area = this.xx * this.zz - this.xz * this.xz
		return out.put((this.xh * this.zz - this.zh * this.xz) / area, 0, (this.zh * this.xx - this.xh * this.xz) / area)
	}
}

export class Ground {
	// How far he lies along the slope.
	along = 0
	// How steep the ground is along x and z.
	readonly rail = new Vec()
	ride = 0
	rise = 0

	private readonly body: Body
	private edge = 0
	private readonly face = new Vec()
	private firm = 0
	private readonly fit = new Fit()
	private floor = 0
	readonly land: Land
	private readonly line = {c: 1, dx: 0, dz: 0, s: 0, way: 0}
	private lift = 0
	private mean = 0
	returned = -1e9
	private adrift = 0
	readonly foam = new Vec()
	splash = -1e9
	private readonly safe = new Vec()
	private readonly caution = new Vec()
	private readonly gap = new Way()
	private readonly spot = new Vec(1e9, 0, 0)
	private readonly tilt = new Quat()
	private readonly was = new Vec()
	private whole = 0

	constructor(body: Body, land: Land) {
		this.body = body
		this.land = land
	}

	get feel() {
		return this.body.feel.ground
	}

	// The highest place to stand on that he could step up to: minus infinity over a void or deep water, infinity inside
	// the earth. The land itself gives 0.35 of a step.
	height(x: number, z: number, y: number) {
		const floor = this.land.floor(x, z, y + (this.feel.step - 0.35))
		return floor < this.land.water(x, z) - this.feel.wade ? -Infinity : floor
	}

	// Expected slope height at (x, z) along the fitted plane under the body.
	private slopeAt(x: number, z: number) {
		return this.body.place.y + this.rail.x * (x - this.body.place.x) + this.rail.z * (z - this.body.place.z)
	}

	// The ground under a point far out, up a slope too.
	beneath(x: number, z: number) {
		const ref = larger(this.body.place.y, this.slopeAt(x, z))
		const floor = this.height(x, z, ref + 0.9)
		return Math.abs(floor - ref) < 2 ? floor : this.under(x, z)
	}

	// Seen from where he stands.
	under(x: number, z: number) {
		const ref = larger(this.body.place.y, this.slopeAt(x, z))
		const floor = this.height(x, z, ref)
		if (floor === Infinity) return ref
		return floor === -Infinity ? this.body.place.y - DEEP : floor
	}

	// That place lies inside a face too high to step on.
	buries(x: number, z: number, y: number) {
		return this.height(x, z, larger(y, this.body.place.y)) === Infinity
	}

	private round(x: number, z: number) {
		return this.height(this.body.place.x + x, this.body.place.z + z, this.body.place.y + 0.5)
	}

	// The line the body goes on: the mean of the ground round him, so that stairs are the slope they make.
	private glide() {
		const dx = this.body.place.x - this.spot.x
		const dz = this.body.place.z - this.spot.z
		if (dx * dx + dz * dz < 1e-8 && this.spot.y === this.body.place.y) return this.mean
		this.spot.set(this.body.place)
		this.fit.start(0.02, this.body.place.y)
		for (const at of SPOTS) {
			const most = 0.1 + this.feel.steep * at.radius
			const a = this.round(at.x, at.z) - this.body.place.y
			const b = this.round(-at.x, -at.z) - this.body.place.y
			if (Math.abs(a) < most && Math.abs(b) < most) {
				this.fit.level(a + b + 2 * this.body.place.y, 1.35 - at.radius)
				this.fit.add(at.x, at.z, (a - b) / 2)
			}
		}
		this.fit.solve(this.rail)
		this.whole = this.fit.count / 9
		this.mean = this.fit.mean()
		return this.mean
	}

	// The way out of a face too high to step on, from the places round him that lie inside it, and how far off it is.
	private wall(x: number, z: number, y: number) {
		this.face.put(0, 0, 0)
		const inside = Array.filter(
			CLOCK,
			angle => this.height(x + exactSin(angle) * 0.16, z + exactCos(angle) * 0.16, y) === Infinity
		)
		for (const angle of inside) {
			this.face.x -= exactSin(angle)
			this.face.z -= exactCos(angle)
		}
		const length = exactHypot(this.face.x, this.face.z)
		if (length < 0.01) return 0
		this.face.x /= length
		this.face.z /= length
		return larger(0.001, 0.16 * exactCos((smaller(inside.length, 6) * Math.PI) / 12))
	}

	// Lying, he needs room behind his hips where his feet found it beside a riser: out of the first thing in the way,
	// following a walkable slope without lifting him.
	fallRoom(dt: number) {
		const place: Vec = this.body.place
		const x = -exactSin(this.body.yaw)
		const z = -exactCos(this.body.yaw)
		const grade = this.rail.x * x + this.rail.z * z
		const blocked = Option.getOrUndefined(
			Array.findFirst(BACK, i => {
				const d = 0.24 * i * this.body.k
				return this.height(place.x + x * d, place.z + z * d, place.y + grade * d) === Infinity
			})
		)
		if (Predicate.isUndefined(blocked)) return
		const d = 0.24 * blocked * this.body.k
		const y = place.y + grade * d
		if (
			this.wall(place.x + x * d, place.z + z * d, y) > 0 ||
			this.wall(place.x + x * d - 0.12 * x, place.z + z * d - 0.12 * z, y) > 0
		) {
			this.clearBack(smaller(3.8 * dt, (1.33 * this.body.k - d) * 0.5))
		}
	}

	private clearBack(by: number) {
		const place: Vec = this.body.place
		const velocity: Vec = this.body.velocity
		const x = place.x + this.face.x * by
		const z = place.z + this.face.z * by
		if (Math.abs(this.height(x, z, place.y) - place.y) > 0.3 || !this.body.contact.roomy(x, z, 0, 0.03)) return
		place.x = x
		place.z = z
		const into = smaller(0, velocity.x * this.face.x + velocity.z * this.face.z)
		velocity.x -= this.face.x * into
		velocity.z -= this.face.z * into
	}

	// Nothing of his way since the step began goes on into a face.
	private slide(x: number, z: number) {
		const place: Vec = this.body.place
		const velocity: Vec = this.body.velocity
		const dx = place.x - this.was.x
		const dz = place.z - this.was.z
		const into = smaller(0, dx * x + dz * z)
		const speed = smaller(0, velocity.x * x + velocity.z * z)
		place.x = this.was.x + dx - x * into
		place.z = this.was.z + dz - z * into
		velocity.x -= x * speed
		velocity.z -= z * speed
		this.body.contact.lean(x, z)
		this.floor = this.height(place.x, place.z, place.y + this.body.alt)
	}

	private stepOff(up: number) {
		this.body.alt = -up
		this.body.vy = smaller(0, this.rise)
		this.rise = 0
		if (this.body.act.def.dash || this.body.act.def.lying) return
		if (!this.body.kind.foe && !this.body.act.on) this.body.coyote = this.body.feel.jump.coyote
		this.body.start('leap', {t: 0.3})
	}

	// Onto the floor of the place he has come to. `from` is where the step began.
	walk(dt: number, from: Vec, preSpeed = 0) {
		this.was.set(from)
		this.floor = this.height(this.body.place.x, this.body.place.z, this.body.place.y + this.body.alt)
		if (this.floor === Infinity || this.whole < 1) this.leave()
		if (this.floor === Infinity) this.stay()
		if (this.body.alt <= 0 && this.whole > 0.5) this.skirt()
		// Along the slope he can end inside the next wall, too.
		if (this.floor === Infinity) this.stay()
		this.guardBank()
		if (this.wades && this.deep(this.body.place.x, this.body.place.z, this.floor)) this.keepAshore()
		if (this.floor === -Infinity) this.floor = this.body.place.y + this.body.alt - DEEP
		const up = this.floor - this.body.place.y
		this.body.place.y = this.floor
		if (this.body.alt > 0) {
			this.fall(up, dt)
			this.toeCatch()
		} else if (up < -this.feel.drop) {
			this.stepOff(up)
		} else {
			this.follow(up, dt)
		}
		this.climb(preSpeed)
	}

	// On his feet, or hopping with them still in the water.
	private get wades() {
		const at: Vec = this.body.place
		return this.body.alt <= 0 || at.y + this.body.alt < this.land.water(at.x, at.z) + 0.04
	}

	// Too deep to stand in, and no edge to fall over.
	private deep(x: number, z: number, floor: number) {
		const bed = this.land.water(x, z) - this.feel.wade + 0.02
		if (floor === -Infinity) return this.was.y < bed + this.feel.drop
		// Out of it he may always go.
		return Number.between(floor, {maximum: smaller(bed, this.was.y - 1e-3), minimum: this.was.y - this.feel.drop})
	}

	// On his feet he goes along deep water, not in: only a leap or a fall takes him there.
	private keepAshore() {
		const dx = this.body.place.x - this.was.x
		const dz = this.body.place.z - this.was.z
		if (!Array.some(ALONG, turn => this.goesAlong(dx, dz, turn))) this.stay()
	}

	private goesAlong(dx: number, dz: number, turn: number) {
		const c = exactCos(turn)
		const s = exactSin(turn)
		const x = this.was.x + (dx * c + dz * s) * c
		const z = this.was.z + (dz * c - dx * s) * c
		const floor = this.height(x, z, this.was.y + this.body.alt)
		if (Math.abs(floor - this.was.y) >= this.feel.drop || this.deep(x, z, floor)) return false
		this.body.place.x = x
		this.body.place.z = z
		this.floor = floor
		const speed: number = this.body.velocity.x
		this.body.velocity.x = (speed * c + this.body.velocity.z * s) * c
		this.body.velocity.z = (this.body.velocity.z * c - speed * s) * c
		return true
	}

	// Nothing there to stand on: back to where the step began.
	private stay() {
		this.body.place.x = this.was.x
		this.body.place.z = this.was.z
		this.body.velocity.x = 0
		this.body.velocity.z = 0
		this.floor = this.height(this.was.x, this.was.z, this.body.place.y + this.body.alt)
		if (this.floor === Infinity) this.floor = this.body.place.y
	}

	// Too steep to walk up: along it.
	private skirt() {
		const x: number = this.rail.x
		const z: number = this.rail.z
		const steep = exactHypot(x, z)
		if (steep <= this.feel.steep || this.body.velocity.x * x + this.body.velocity.z * z <= 0) return
		this.slide(-x / steep, -z / steep)
	}

	// A face too high to step on keeps a hand's breadth away, so that he slides along it however ragged it is.
	private leave() {
		for (const nth of THRICE) {
			const far = this.wall(this.body.place.x, this.body.place.z, this.body.place.y + this.body.alt)
			if (nth === 0 && far >= 0.1 && far < 0.13) this.body.contact.lean(this.face.x, this.face.z)
			if (far === 0 || far >= 0.1) return
			this.body.place.x += this.face.x * (0.115 - far)
			this.body.place.z += this.face.z * (0.115 - far)
			this.slide(this.face.x, this.face.z)
		}
	}

	private fall(up: number, dt: number) {
		this.body.alt -= up
		this.rise = 0
		this.ride *= exactExp(-dt * 5)
		// The next step of a stair, higher than he is yet: it carries him on up, never higher than his jump alone.
		const left = this.body.vy ** 2 + 2 * this.body.feel.fall.gravity * this.body.alt
		if (this.body.alt <= 0 && this.body.vy > 0 && left > 0) {
			this.ride = larger(-0.45, this.ride + this.body.alt)
			this.body.vy = Math.sqrt(left)
			this.body.alt = 0.001
		} else if (this.body.alt <= 0) {
			this.ride += this.body.alt
			this.body.touchdown()
			this.mean = this.glide()
		} else if (this.body.alt > 8 && this.body.vy < -15 && !this.lands) {
			this.returnToLand()
		}
	}

	// The hips follow the ground softly, over steps as over a slope.
	private follow(up: number, dt: number) {
		// Project travel onto the fitted slope. Differencing tread heights
		// instead would feed a pulse into the hips at each riser.
		const dx = this.body.place.x - this.was.x
		const dz = this.body.place.z - this.was.z
		const mean = this.glide()
		const most = this.feel.follows + this.feel.followsRun * exactHypot(this.body.velocity.x, this.body.velocity.z)
		const soft: number = this.feel.soft
		const speed = clamp((dx * this.rail.x + dz * this.rail.z) / dt, -most, most)
		const y = this.body.place.y - up + this.ride
		const gains = clamp(
			(speed + (mean - y) * this.feel.settles - this.rise) * (1 - exactExp(-dt * this.feel.answers)),
			-soft * dt,
			(this.body.act.def.dash ? 3 * soft : soft) * dt
		)
		this.rise += gains
		// If a climb outruns the spring, catch up to the fitted plane, not
		// the next stair. Leave the action's own crouch and bob untouched.
		const follow = y + this.rise * dt
		this.ride = follow - this.body.place.y
		this.ride += larger(0, mean - follow - 0.04) * (1 - exactExp(-dt * this.feel.catches))
		// The hill goes down faster than he does: he is in the air, from where his hips are.
		if (this.ride > 0.45) {
			this.stepOff(-this.ride)
			this.ride = 0
		}
		this.ride = larger(this.ride, -0.45)
	}

	get slopeTilt() {
		return this.tilt
	}

	// Lying, he lies along the slope and on the edges of the steps.
	incline(dt: number, hips: Vec, turns: readonly Quat[]) {
		const y = this.body.place.y + this.ride
		const h = (hips.y - y) / this.body.k
		const chest = turns[1]
		const upY = Predicate.isUndefined(chest) ? 1 : 1 - 2 * (chest.x * chest.x + chest.z * chest.z)
		const collapse = larger(smooth(h, 0.72, 0.22), smooth(1 - Math.abs(upY), 0.15, 0.68))
		const lies = this.lyingShare(collapse)
		const share = 1 - exactExp(-dt * (this.body.dead ? 12 : 9))
		this.along += (lies - this.along) * share
		if (this.body.act.def.lying) this.edge += (this.bump() - this.edge) * share
		const up = this.body.alt > 0 ? 0 : this.edge * this.along
		this.body.rig.setGround(larger(y, this.mean) + up, this.rail.x, this.rail.z, this.body.place.x, this.body.place.z)
		const steep = exactHypot(this.rail.x, this.rail.z)
		const angle = (exactAtan2(steep, 1) * this.along) / 2
		if (angle < 0.002) {
			this.tilt.put(0, 0, 0, 1)
			hips.put(hips.x, hips.y + up, hips.z)
			return
		}
		const s = exactSin(angle) / steep
		this.tilt.put(this.rail.z * -s, 0, this.rail.x * s, exactCos(angle))
		hips.put(hips.x - this.body.place.x, hips.y - y, hips.z - this.body.place.z).turn(this.tilt)
		hips.put(hips.x + this.body.place.x, hips.y + (y + up), hips.z + this.body.place.z)
		for (const turn of turns) turn.product(this.tilt, turn)
	}

	private lyingShare(collapse: number) {
		if (!this.body.act.def.lying) return 0
		if (!this.body.dead) return 1
		return larger(this.along, collapse)
	}

	// How far the edges of steps and stones stand out of the slope under him.
	private bump() {
		const out = (x: number, z: number) => {
			const edge = this.round(x, z) - this.mean - this.rail.x * x - this.rail.z * z
			return edge < 0.25 ? edge : -Infinity
		}
		const least = this.body.place.y - this.mean
		return clamp(
			Array.reduce(SPOTS, least, (most, at) => larger(larger(most, out(at.x, at.z)), out(-at.x, -at.z))),
			0,
			0.25
		)
	}

	private ahead(x: number, z: number) {
		const at: Vec = this.body.place
		return this.height(at.x + x, at.z + z, at.y + this.body.feel.climb.highest - (this.feel.step - 0.35)) - at.y
	}

	// A ledge he runs at, up to a man's chest: up he goes at once, keeping most of his speed.
	private climb(preSpeed: number) {
		const body: Body = this.body
		if (body.kind.foe || body.act.on || body.alt > 0) return
		const climb: Handling['climb'] = body.feel.climb
		const speed = exactHypot(body.want.x, body.want.z)
		if (speed < climb.least) return
		const x = body.want.x / speed
		const z = body.want.z / speed
		const fast = smaller(preSpeed, body.feel.run.sprint)
		const up = this.ledge(x, z, fast)
		if (up === 0) return
		const vault = larger(climb.vault, fast * lerp(climb.keeps, climb.keepsLeast, smooth(up, climb.low, climb.highest)))
		body.leave(Math.sqrt(2 * body.feel.fall.gravity * (up + climb.clears)))
		body.gain.put(0, 0, 0)
		body.velocity.x = x * vault
		body.velocity.z = z * vault
		body.start('leap')
		body.tell('jump', body.place, 1)
	}

	private get mayCatch() {
		const body: Body = this.body
		return (
			!body.kind.foe &&
			!body.toeCaught &&
			body.alt > 0.05 &&
			body.act.name === 'leap' &&
			body.vy <= body.feel.climb.catchBelow
		)
	}

	// If a jump barely clips under a lip he could stand on, his toes catch it, once: up he goes and on over it.
	private toeCatch() {
		const body: Body = this.body
		const climb: Handling['climb'] = body.feel.climb
		const wish = exactHypot(body.want.x, body.want.z)
		if (!this.mayCatch || wish <= body.feel.stick.goes) return
		const x = body.want.x / wish
		const z = body.want.z / wish
		const y = body.place.y + body.alt
		const top = this.lipAhead(x, z, y)
		const gap = top - y
		if (gap <= 0.04 || gap > climb.catch) return
		if (!body.contact.roomy(body.place.x + x * 0.62, body.place.z + z * 0.62, top - body.place.y)) return
		body.leave(smaller(climb.catchRise, Math.sqrt(2 * body.feel.fall.gravity * (gap + climb.catchClears))))
		body.toeCaught = true
		const lacks = larger(0, climb.catchSpeed - (body.velocity.x * x + body.velocity.z * z))
		body.velocity.x += x * lacks
		body.velocity.z += z * lacks
		body.tell('step', body.place, 0.85)
	}

	private lipAhead(x: number, z: number, y: number) {
		const highest: number = this.body.feel.climb.catch
		const solid = this.body.contact.lip(x, z, y, {highest, lowest: 0.04})
		if (solid > 0) return y + solid
		const at: Vec = this.body.place
		// A rising slope is not a lip: the ground must break sharply just ahead.
		const floor = this.height(at.x + x * 0.58, at.z + z * 0.58, y + 0.52)
		return floor - this.height(at.x + x * 0.26, at.z + z * 0.26, y + 0.52) < 0.4 ? -Infinity : floor
	}

	// How high he goes up to stand on what is ahead: a solid with a top, or earth too high to step on. None is 0.
	private ledge(x: number, z: number, speed: number) {
		const highest: number = this.body.feel.climb.highest
		const place: Vec = this.body.place
		const contact: Contact = this.body.contact
		const lip = contact.ledge(x, z, {highest, lowest: this.feel.step, speed})
		if (lip.up > 0) return this.isTop(x, z, lip) || this.isRail(x, z, lip) ? lip.up : 0
		const blocked = this.height(place.x + x * 0.3, place.z + z * 0.3, place.y) === Infinity
		if (Array.isReadonlyArrayEmpty(contact.touches) || !blocked) return 0
		const high = this.ahead(x * 0.6, z * 0.6)
		if (high <= this.feel.step || high > highest) return 0
		return contact.roomy(place.x + x * 0.6, place.z + z * 0.6, high) ? high : 0
	}

	private isTop(x: number, z: number, lip: {readonly distance: number; readonly up: number}) {
		const over = lip.distance + 0.36
		return Math.abs(this.ahead(x * over, z * over) - lip.up) <= 0.05
	}

	// Low, with ground behind it: he goes over.
	private isRail(x: number, z: number, lip: {readonly distance: number; readonly up: number}) {
		if (lip.up >= 0.7 || lip.distance >= 0.5 || Math.abs(this.ahead(x * 0.9, z * 0.9)) >= this.feel.drop) return false
		return this.body.contact.roomy(this.body.place.x + x * 0.9, this.body.place.z + z * 0.9, 0)
	}

	// Carried through the air to a place.
	hang(at: Vec) {
		const floor = this.height(at.x, at.z, at.y)
		const under = floor === -Infinity ? at.y - DEEP : floor
		this.body.place.put(at.x, floor === Infinity ? at.y : under, at.z)
		this.body.alt = larger(0.001, at.y - this.body.place.y)
		this.ride *= 0.9
		this.rise = 0
	}

	// Come down from there: level with the ground at once.
	alight() {
		this.mean = this.glide()
		this.ride = 0
	}

	// A hero may fall as deep as he likes, if there is ground or water below to end it.
	private get lands() {
		const place: Vec = this.body.place
		const floor = this.land.floor(place.x, place.z, place.y + this.body.alt)
		return !this.body.kind.foe && floor > -1e5
	}

	// Whether he has gone into the sea, off the edge of the world or into a wall for good, and what brings him back.
	shore(dt: number) {
		const body: Body = this.body
		if (body.dead && body.kind.foe) return
		// What lies under a rope is no danger to who hangs on it.
		if (body.act.flies) {
			this.adrift = 0
			return
		}
		if (body.contact.trapped) {
			this.returnToLand()
			return
		}
		const sea = this.land.water(body.place.x, body.place.z)
		if (body.alt <= 0 && body.place.y > sea + 0.08) {
			this.remember(dt)
		} else if (Number.between(body.place.y, {maximum: sea + 0.08, minimum: sea - this.feel.wade})) {
			// He wades, or jumps from where he does.
			this.adrift = 0
		} else {
			this.sink(dt, sea)
		}
	}

	// A rope let him go over a place he can stand on: from here on it is that one he comes back to.
	reach(at: Vec) {
		if (this.stable(at.x, at.y, at.z)) this.safe.set(at)
	}

	// Where he stands well, to come back to.
	private remember(dt: number) {
		const place: Vec = this.body.place
		this.adrift = 0
		this.firm -= dt
		if (this.firm > 0) return
		this.firm = 0.055
		if (this.stable(place.x, place.y, place.z)) this.safe.set(place)
	}

	// Falling, he has a virtual floor forty metres underneath. Only his feet, never that floor, can touch the sea.
	private sink(dt: number, sea: number) {
		const body: Body = this.body
		const y = body.place.y + body.alt
		const lost = body.alt > 8 && this.height(body.place.x, body.place.z, y) === -Infinity
		this.adrift = lost ? this.adrift + dt : 0
		const wet = y + this.ride <= sea + 0.035
		if (wet) {
			this.foam.put(body.place.x, sea + 0.07, body.place.z)
			this.splash = body.time
			if (exactHypot(body.place.x - this.safe.x, body.place.z - this.safe.z) > NEAR) {
				this.nearest(body.place.x, sea, body.place.z)
			}
		}
		if (wet || this.adrift >= body.feel.fall.lost) this.returnToLand()
	}

	private dry(x: number, y: number, z: number) {
		return y > this.land.water(x, z) + 0.08 && Math.abs(this.land.floor(x, z, y) - y) < 0.44
	}

	stable(x: number, y: number, z: number) {
		return (
			this.dry(x, y, z) &&
			this.dry(x - 0.48, y, z) &&
			this.dry(x + 0.48, y, z) &&
			this.dry(x, y, z - 0.48) &&
			this.dry(x, y, z + 0.48) &&
			!Array.some(
				this.land.near(x, z, 0.5),
				solid => solid.y1 > y + this.feel.step && solid.y0 < y + 1.75 && solid.away(x, z, this.gap).d < 0.48
			)
		)
	}

	private get start() {
		return this.body.kind.foe ? this.land.start.foe : this.land.start.hero
	}

	// Where he went in, the bank is often nearer than where he last stood.
	private nearest(x: number, y: number, z: number) {
		for (const by of ROUND) {
			const floor = this.land.floor(x + by.x, z + by.z, y + 2)
			if (Math.abs(floor - y) < 2 && this.stable(x + by.x, floor, z + by.z)) {
				this.safe.put(x + by.x, floor, z + by.z)
				return true
			}
		}
		return false
	}

	// A spawn just on the lip, or a deck that has since moved away.
	private surer() {
		const safe: Vec = this.safe
		if (this.stable(safe.x, safe.y, safe.z) || this.nearest(safe.x, safe.y, safe.z)) return
		safe.put(this.start.x, this.start.y, this.start.z)
	}

	// Do not take a damaged pose, velocity or target into another pair's step.
	home() {
		if (!isFiniteNumber(this.safe.x + this.safe.y + this.safe.z)) return this.start
		this.surer()
		return {x: this.safe.x, y: this.safe.y, yaw: this.start.yaw, z: this.safe.z}
	}

	// Do not walk straight back over the edge on the same held stick: go along it.
	// Release, turn or jump and the guard is gone.
	private guardBank() {
		if (this.caution.y <= 0) return
		const place: Vec = this.body.place
		const want: Vec = this.body.want
		const speed = exactHypot(want.x, want.z)
		if (this.body.alt > 0 || speed < 0.1 || want.x * this.caution.x + want.z * this.caution.z < speed * 0.72) {
			this.caution.y = 0
			return
		}
		const x = place.x + this.caution.x * 1.1
		const z = place.z + this.caution.z * 1.1
		const ahead = this.height(x, z, place.y)
		if (this.floor < place.y - this.feel.drop || (ahead <= place.y - 1.1 && !this.deep(x, z, ahead))) this.keepAshore()
		this.caution.y -= (place.x - this.was.x) * this.caution.x + (place.z - this.was.z) * this.caution.z
	}

	private retreat() {
		const want: Vec = this.body.want
		const speed = exactHypot(want.x, want.z)
		if (this.body.kind.foe || speed < 0.1) return
		this.caution.put(want.x / speed, CAUTIOUS, want.z / speed)
		const from = new Vec().set(this.safe)
		for (const step of AHEAD) {
			const x = from.x - this.caution.x * 0.45 * step
			const z = from.z - this.caution.z * 0.45 * step
			const y = this.height(x, z, this.safe.y)
			if (Math.abs(y - this.safe.y) > 0.4 || !this.stable(x, y, z)) return
			this.safe.put(x, y, z)
		}
	}

	private returnToLand() {
		this.body.hook.drop()
		this.surer()
		if (!this.body.contact.trapped) this.retreat()
		this.returned = this.body.time
		this.adrift = 0
		this.firm = 0
		this.body.lost = 2
		this.body.place.set(this.safe)
		this.body.leave(0)
		this.body.alt = 0
		this.body.rollBuffered = false
		this.body.velocity.put(0, 0, 0)
		this.body.gain.put(0, 0, 0)
		if (!this.body.dead) {
			this.body.act = this.body.idle
			this.body.feet.mode = 'stand'
		}
		this.settle()
		this.body.tell('back', this.body.place, 1)
	}

	// Put somewhere: on his feet, on the floor there.
	settle() {
		for (const nth of LIFTS) {
			this.floor = this.height(this.body.place.x, this.body.place.z, this.body.place.y + 0.7 * nth)
			if (this.floor !== Infinity) break
		}
		if (Math.abs(this.floor) < 1e6) this.body.place.y = this.floor
		this.ride = this.glide() - this.body.place.y
		this.rise = 0
		this.safe.set(this.body.place)
		this.body.contact.forget()
		this.body.first = true
		this.body.feet.set()
	}

	private near(x: number, z: number) {
		const ref = this.slopeAt(x, z)
		const floor = this.height(x, z, larger(this.body.place.y, ref) + 0.3)
		return floor > smaller(this.body.place.y, ref) - this.feel.drop - 0.45 && floor < Infinity ? floor : -Infinity
	}

	// Where a foot will stand: on this side of an edge, and clear of the risers round its tread.
	private spotFor(foot: Foot, length: number) {
		const place: Vec = this.body.place
		const spot = this.face.put(foot.to.x, this.near(foot.to.x, foot.to.z), foot.to.z)
		for (const _ of TRIES) {
			if (spot.y > -Infinity) break
			spot.x = lerp(spot.x, place.x, 0.3)
			spot.z = lerp(spot.z, place.z, 0.3)
			spot.y = this.near(spot.x, spot.z)
		}
		if (spot.y === -Infinity) spot.y = place.y
		const turned = {c: exactCos(foot.toYaw), s: exactSin(foot.toYaw), toe: this.body.rig.build.toe + 0.02}
		const go = this.clearOf(spot, turned, length)
		if (go === 0) return spot
		spot.x += turned.s * go
		spot.z += turned.c * go
		const floor = this.near(spot.x, spot.z)
		if (floor > -Infinity) spot.y = floor
		return spot
	}

	// The foot lies flat on one tread, or turned with the slope.
	tread(foot: Foot, dt: number, options: {readonly now: boolean}) {
		const steep: number = this.feel.steep
		const length = this.body.rig.build.ball + this.body.rig.build.heel
		const spot = this.spotFor(foot, length)
		const s = exactSin(foot.toYaw)
		const c = exactCos(foot.toYaw)
		const settles = options.now || foot.share > 0.8 ? 1 : 1 - exactExp(-dt * 40)
		foot.to.put(spot.x, settles === 1 ? spot.y : foot.to.y + (spot.y - foot.to.y) * settles, spot.z)
		const heel = this.near(spot.x - s * length, spot.z - c * length)
		const middle = this.near(spot.x - (s * length) / 2, spot.z - (c * length) / 2)
		const flat = Math.abs(middle - (heel + spot.y) / 2) < 0.025 && Math.abs(heel - spot.y) <= steep * length
		const pitch = flat ? exactAtan2(heel - spot.y, length) : 0
		// After pitching about local X, the side grade is measured in the pitched frame.
		const cross = this.near(spot.x + c * 0.1, spot.z - s * 0.1) - this.near(spot.x - c * 0.1, spot.z + s * 0.1)
		foot.level(pitch, flat && Math.abs(cross) <= steep * 0.2 ? exactAtan2(cross * exactCos(pitch), 0.2) : 0, dt)
	}

	private rises(spot: Vec, turned: Turned, along: number) {
		const least = spot.y + 0.06 + this.feel.steep * Math.abs(along)
		return this.near(spot.x + turned.s * along, spot.z + turned.c * along) > least
	}

	// A riser before the toes or behind the heel: the foot moves on its tread until it is free of both, the toes first.
	private clearOf(spot: Vec, turned: Turned, length: number) {
		if (this.rises(spot, turned, turned.toe)) {
			return -firstNudge(by => !this.rises(spot, turned, turned.toe - by))
		}
		if (!this.rises(spot, turned, -length)) return 0
		return firstNudge(by => !this.rises(spot, turned, by - length) || this.rises(spot, turned, by + turned.toe + 0.03))
	}

	// The tread a standing foot is on, looked for from as high up as the aim does.
	sole(foot: Foot) {
		const floor = this.near(foot.ball.x, foot.ball.z)
		return floor > -Infinity ? floor : foot.ball.y
	}

	// Keep a sliding lying foot aligned to the ground slope.
	align(foot: Foot, dt: number) {
		const s = exactSin(foot.yaw)
		const c = exactCos(foot.yaw)
		const along = this.rail.x * s + this.rail.z * c
		const across = this.rail.x * c - this.rail.z * s
		const pitch = exactAtan2(-along, 1)
		foot.level(pitch, exactAtan2(across * exactCos(pitch), 1), dt)
	}

	// How high an ankle has to be here for heel, ball and toe to be over every tread, those it is coming to as well.
	clearance(foot: Foot, tilt: number, dx: number, dz: number) {
		const size = this.body.rig.build
		const way = exactHypot(dx, dz)
		const n = exactSin(tilt)
		const c = exactCos(tilt)
		const bend = way > 0 ? 1 - clamp(foot.toe / larger(tilt, 0.02)) : 1
		const heel = size.ankle * c - size.heel * n
		const ball = size.ankle * c + size.ball * n
		this.line.c = exactCos(foot.yaw)
		this.line.s = exactSin(foot.yaw)
		this.line.dx = dx / way
		this.line.dz = dz / way
		this.lift = -1e9
		this.line.way = 0
		this.clears(foot, -size.heel * c - size.ankle * n, heel)
		this.line.way = way > 0.02 ? way : 0
		this.clears(foot, size.ball * c - size.ankle * n, ball)
		this.clears(foot, size.ball * c - size.ankle * n + size.toe, ball + size.toe * n * bend)
		return this.lift
	}

	private clears(foot: Foot, along: number, up: number) {
		const x = foot.ankle.x + this.line.s * along
		const z = foot.ankle.z + this.line.c * along
		this.rest(x, z, {by: 0, up})
		for (const step of AHEAD) {
			const d = step * 0.09
			if (d > this.line.way) return
			this.rest(x + this.line.dx * d, z + this.line.dz * d, {by: d * 1.3, up})
		}
	}

	private rest(x: number, z: number, held: {readonly by: number; readonly up: number}) {
		const floor = this.height(x, z, larger(this.body.place.y, this.slopeAt(x, z)) + 0.4)
		if (floor < 1e6) this.lift = larger(this.lift, floor + held.up - held.by)
	}

	keep(tape: Tape) {
		this.along = tape.num(this.along)
		this.edge = tape.num(this.edge)
		this.firm = tape.num(this.firm)
		this.mean = tape.num(this.mean)
		tape.vec(this.rail)
		this.ride = tape.num(this.ride)
		this.rise = tape.num(this.rise)
		this.returned = tape.num(this.returned)
		this.adrift = tape.num(this.adrift)
		this.splash = tape.num(this.splash)
		tape.vec(this.foam)
		tape.vec(this.safe)
		tape.vec(this.caution)
		tape.vec(this.spot)
		this.whole = tape.num(this.whole)
	}
}
