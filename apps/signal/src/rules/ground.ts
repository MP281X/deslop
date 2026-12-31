// The ground under a body. `place.y` is the floor under him, `alt` how far above it his feet are.
import {Array, Predicate, Tuple} from 'effect'

import type {Body} from './body.ts'
import {exactAtan2, exactCos, exactExp, exactHypot, exactSin, exactTan} from './exact.ts'
import type {Foot} from './foot.ts'
import type {Handling} from './handling.ts'
import type {Land, Ride} from './land.ts'
import {clamp, isFiniteNumber, larger, lerp, smaller, smooth} from './math.ts'
import {Way} from './solid.ts'
import type {Tape} from './tape.ts'
import {Quat, Vec} from './vector.ts'

const DROP = 0.5
const DEEP = 40
// The deepest water he stands in, whether walking or letting go of a rope.
const WADE = 0.85
const SLIP = 0.67
// Metres a second squared the hips may gain in height, and fall.
const SOFT = 40
// What carries him, when he was only just put there.
const PUT = -1
// Where the slope under him is felt.
const THRICE = [0, 1, 2] as const
const RINGS = [0.28, 0.56, 0.85] as const
const WAYS = [
	[0, 1],
	[0.8660254, 0.5],
	[0.8660254, -0.5]
] as const
const TRIES = [0, 1, 2, 3] as const
const AHEAD = [1, 2, 3, 4] as const
const NUDGES = [0.03, 0.06, 0.09, 0.12, 0.15, 0.18, 0.21, 0.24] as const
const RAD = Math.PI / 180
// Metres walked up, of which the land itself gives 0.35, walked down, a void, and water he walks in.
export const STEP = 0.45
const MORE = STEP - 0.35
// The steepest way up, and the steepest slippery ground that still holds him.
const STEEP = exactTan(46 * RAD)
const SIXTHS = [...WAYS, ...Array.map(WAYS, way => Tuple.make(-way[0], -way[1]))]
const CLOCK = Array.makeBy(12, index => (index * Math.PI) / 6)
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
	slipX = 0
	slipZ = 0

	private readonly body: Body
	private readonly deck: Ride = {dx: 0, dy: 0, dz: 0, id: 0, turn: 0, vx: 0, vy: 0, vz: 0}
	private downX = 0
	private downZ = 0
	private edge = 0
	private readonly face = new Vec()
	private firm = 0
	private readonly fit = new Fit()
	private floor = 0
	private readonly land: Land
	private readonly line = {c: 1, dx: 0, dz: 0, s: 0, way: 0}
	private lift = 0
	private mean = 0
	private readonly rides: Ride = {dx: 0, dy: 0, dz: 0, id: 0, turn: 0, vx: 0, vy: 0, vz: 0}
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

	// The highest place to stand on that he could step up to: minus infinity over a void or deep water, infinity inside
	// the earth.
	height(x: number, z: number, y: number) {
		const floor = this.land.floor(x, z, y + MORE)
		return floor < this.land.water(x, z) - WADE ? -Infinity : floor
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
		for (const radius of RINGS) {
			const most = 0.1 + STEEP * radius
			for (const way of WAYS) {
				const x = way[0] * radius
				const z = way[1] * radius
				const a = this.round(x, z) - this.body.place.y
				const b = this.round(-x, -z) - this.body.place.y
				if (Math.abs(a) < most && Math.abs(b) < most) {
					this.fit.level(a + b + 2 * this.body.place.y, 1.35 - radius)
					this.fit.add(x, z, (a - b) / 2)
				}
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

	// The feet can fit beside a riser where the spine cannot. Find the first
	// obstruction behind the hips, following a walkable slope without lifting him.
	fallRoom(dt: number) {
		const x = -exactSin(this.body.yaw)
		const z = -exactCos(this.body.yaw)
		const grade = this.rail.x * x + this.rail.z * z
		for (const i of [1, 2, 3, 4, 5]) {
			const d = 0.24 * i * this.body.k
			const a = this.body.place.x + x * d
			const b = this.body.place.z + z * d
			const y = this.body.place.y + grade * d
			if (this.height(a, b, y) === Infinity) {
				if (this.wall(a, b, y) > 0 || this.wall(a - 0.12 * x, b - 0.12 * z, y) > 0) {
					this.clearBack(smaller(3.8 * dt, (1.33 * this.body.k - d) * 0.5))
				}
				return
			}
		}
	}

	private clearBack(by: number) {
		const x = this.body.place.x + this.face.x * by
		const z = this.body.place.z + this.face.z * by
		if (
			Math.abs(this.height(x, z, this.body.place.y) - this.body.place.y) > 0.3 ||
			!this.body.contact.roomy(x, z, 0, 0.03)
		) {
			return
		}
		this.body.place.x = x
		this.body.place.z = z
		const into = smaller(0, this.body.velocity.x * this.face.x + this.body.velocity.z * this.face.z)
		this.body.velocity.x -= this.face.x * into
		this.body.velocity.z -= this.face.z * into
	}

	// From one thing that moves to another, or off it.
	private change(now: {readonly on: boolean}) {
		if (this.deck.id !== 0) {
			this.body.velocity.x += this.deck.vx
			this.body.velocity.z += this.deck.vz
			this.body.vy += this.body.alt > 0 ? this.deck.vy : 0
		}
		if (now.on && this.deck.id !== PUT) {
			this.body.velocity.x -= this.rides.vx
			this.body.velocity.z -= this.rides.vz
		}
	}

	// What he stands on moves: he goes along with all of him, and is at rest upon it. Off it he keeps its speed, once.
	carry() {
		const reach = this.body.place.y + MORE
		const on = this.body.alt <= 0 && this.land.ride({x: this.body.place.x, y: reach, z: this.body.place.z}, this.rides)
		if (this.body.alt > 0 && this.deck.id === 0) return
		if (
			(on && this.deck.id !== 0 && this.deck.id !== PUT) ||
			(this.body.alt > 0 && this.land.ride({x: this.body.place.x, y: reach, z: this.body.place.z}, this.rides))
		) {
			this.body.ride(this.rides)
			this.mean += this.rides.dy
		}
		if (on ? this.deck.id !== this.rides.id : this.deck.id !== 0) this.change({on})
		this.deck.id = on ? this.rides.id : 0
		this.deck.vx = this.rides.vx
		this.deck.vy = this.rides.vy
		this.deck.vz = this.rides.vz
	}

	// A fallen fighter cannot step, but a moving deck still picks up the whole pose.
	carryStill() {
		const at = this.body.place
		if (!this.land.ride({x: at.x, y: at.y + MORE, z: at.z}, this.rides)) return
		const y = this.height(at.x, at.z, at.y)
		if (!isFiniteNumber(y)) return
		this.rides.dy = y - at.y
		this.body.ride(this.rides)
	}

	// Nothing of his way since the step began goes on into a face.
	private slide(x: number, z: number, share = 1) {
		const dx = this.body.place.x - this.was.x
		const dz = this.body.place.z - this.was.z
		const into = smaller(0, dx * x + dz * z) * share
		const speed = smaller(0, this.body.velocity.x * x + this.body.velocity.z * z) * share
		this.body.place.x = this.was.x + dx - x * into
		this.body.place.z = this.was.z + dz - z * into
		this.body.velocity.x -= x * speed
		this.body.velocity.z -= z * speed
		this.body.contact.lean(x, z)
		this.floor = this.height(this.body.place.x, this.body.place.z, this.body.place.y + this.body.alt)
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
		if (this.floor === Infinity) {
			this.stay()
		}
		if (this.body.alt <= 0 && this.whole > 0.5) this.skirt()
		this.slip(dt)
		// A slide across the slope can end inside the next wall, too.
		if (this.floor === Infinity) this.stay()
		this.guardBank()
		if (this.floor === -Infinity) this.floor = this.body.place.y + this.body.alt - DEEP
		const up = this.floor - this.body.place.y
		this.body.place.y = this.floor
		if (this.body.alt > 0) {
			this.fall(up, dt)
			this.toeCatch()
		} else if (up < -DROP) {
			this.stepOff(up)
		} else {
			this.follow(up, dt)
		}
		this.climb(preSpeed)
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
		const steep = exactHypot(this.rail.x, this.rail.z)
		if (steep > STEEP && this.body.velocity.x * this.rail.x + this.body.velocity.z * this.rail.z > 0) {
			this.slide(-this.rail.x / steep, -this.rail.z / steep)
		}
	}

	// A face too high to step on keeps a hand's breadth away, so that he slides along it however ragged it is.
	private leave() {
		for (const nth of THRICE) {
			const far = this.wall(this.body.place.x, this.body.place.z, this.body.place.y + this.body.alt)
			if (far === 0) return
			if (far >= 0.1) {
				if (nth === 0 && far < 0.13) this.body.contact.lean(this.face.x, this.face.z)
				return
			}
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
		const left =
			this.body.alt <= 0 && this.body.vy > 0 ? this.body.vy ** 2 + 2 * this.body.feel.fall.gravity * this.body.alt : 0
		if (left > 0) {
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
		const most = 0.4 + 1.3 * exactHypot(this.body.velocity.x + this.slipX, this.body.velocity.z + this.slipZ)
		const soft = this.body.act.def.dash ? 3 * SOFT : SOFT
		const speed = clamp((dx * this.rail.x + dz * this.rail.z) / dt, -most, most)
		const y = this.body.place.y - up + this.ride
		this.rise += clamp((speed + (mean - y) * 7 - this.rise) * (1 - exactExp(-dt * 15)), -SOFT * dt, soft * dt)
		// If a climb outruns the spring, catch up to the fitted plane, not
		// the next stair. Leave the action's own crouch and bob untouched.
		const follow = y + this.rise * dt
		const lag = larger(0, mean - follow - 0.04)
		this.ride = clamp(follow + lag * (1 - exactExp(-dt * 32)) - this.body.place.y, -0.45, 0.45)
	}

	private quicken(go: number, dt: number, grip: number) {
		this.slide(this.downX, this.downZ, grip)
		const dx = this.downX * go - this.slipX
		const dz = this.downZ * go - this.slipZ
		const length = exactHypot(dx, dz)
		const share = length > 0 ? smaller(1, (5 * dt) / length) : 0
		this.slipX += dx * share
		this.slipZ += dz * share
	}

	private slow(dt: number) {
		const speed = exactHypot(this.slipX, this.slipZ)
		const share = speed > 0 ? larger(0, speed - 9 * dt) / speed : 0
		this.slipX *= share
		this.slipZ *= share
	}

	// What stands in the way stops it.
	private stopSlip() {
		for (const touch of this.body.contact.touches) {
			const into = this.slipX * touch.x + this.slipZ * touch.z
			if (into < 0) {
				this.slipX -= touch.x * into
				this.slipZ -= touch.z * into
			}
		}
	}

	// Steep and slippery ground that falls evenly does not hold him: down he goes, slowly, his feet with him, and no step
	// or jump leads up it. Off it he keeps that speed, and until he lands he comes no higher up the same slope.
	private slip(dt: number) {
		const grip = this.body.kind.foe ? 1 : this.body.envBlend
		if (this.body.alt > 0) {
			if (this.downX !== 0 || this.downZ !== 0) this.slide(this.downX, this.downZ, grip)
			if (grip < 1) this.slow(dt)
			return
		}
		const go = this.slideSpeed(grip)
		this.downX = go > 0 ? this.face.x : 0
		this.downZ = go > 0 ? this.face.z : 0
		if (go > 0) this.quicken(go, dt, grip)
		else this.slow(dt)
		this.stopSlip()
		if (go > 0) this.slideFeet(dt)
	}

	private slideSpeed(grip: number) {
		const steep = grip > 0 ? this.evenFall() : 0
		if (steep <= SLIP) return 0
		const base = smaller(3, 1.1 + 2.4 * (steep - SLIP))
		return this.body.kind.foe ? base : base * (1 + 0.2 * this.body.wetness) * grip
	}

	private slideFeet(dt: number) {
		for (const foot of this.body.feet.pair) {
			if (foot.down) {
				foot.ball.x += this.slipX * dt
				foot.ball.z += this.slipZ * dt
				foot.ball.y = this.sole(foot)
			}
		}
	}

	// The fall that fits the even ones of six directions best. A step or an edge is not even, and holds.
	private evenFall() {
		if (!(Math.abs(this.floor) < 1e6 && this.land.slick(this.body.place.x, this.body.place.z, this.floor))) return 0
		this.fit.start(0, 0)
		for (const way of SIXTHS) {
			const x: number = way[0]
			const z: number = way[1]
			const a =
				(this.floor - this.height(this.body.place.x + x * 0.08, this.body.place.z + z * 0.08, this.floor + 0.3)) / 0.08
			const b =
				(this.floor - this.height(this.body.place.x + x * 0.16, this.body.place.z + z * 0.16, this.floor + 0.3)) /
					0.08 -
				a
			if (Math.abs(a) < 4 && Math.abs(a - b) < 0.12 + 0.2 * Math.abs(a)) this.fit.add(x, z, a)
		}
		this.face.put(0, 0, 0)
		if (this.fit.count <= 2) return 0
		this.fit.solve(this.face)
		const steep = exactHypot(this.face.x, this.face.z)
		if (steep > 0.01) {
			this.face.x /= steep
			this.face.z /= steep
		}
		return steep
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
		const edges = Array.flatMap(RINGS, radius =>
			Array.map(SIXTHS, way => {
				const x = way[0] * radius
				const z = way[1] * radius
				const edge = this.round(x, z) - this.mean - this.rail.x * x - this.rail.z * z
				return edge < 0.25 ? edge : -Infinity
			})
		)
		return clamp(Array.reduce(edges, this.body.place.y - this.mean, larger), 0, 0.25)
	}

	private ahead(x: number, z: number) {
		return (
			this.height(
				this.body.place.x + x,
				this.body.place.z + z,
				this.body.place.y + this.body.feel.climb.highest - MORE
			) - this.body.place.y
		)
	}

	// A ledge he runs at, up to a man's chest: up he goes at once, keeping most of his speed.
	private climb(preSpeed: number) {
		if (this.body.kind.foe || this.body.act.on || this.body.alt > 0) return
		const speed = exactHypot(this.body.want.x, this.body.want.z)
		if (speed < this.body.feel.climb.least) return
		const x = this.body.want.x / speed
		const z = this.body.want.z / speed
		const up = this.ledge(x, z, smaller(preSpeed, this.body.feel.run.sprint))
		if (up === 0) return
		const climb: Handling['climb'] = this.body.feel.climb
		const retain = lerp(climb.keeps, climb.keepsLeast, smooth(up, 0.65, climb.highest))
		const vault = larger(climb.vault, smaller(preSpeed, this.body.feel.run.sprint) * retain)
		this.body.coyote = 0
		this.body.toeCaught = false
		this.body.alt = 0.001
		this.body.vy = Math.sqrt(2 * this.body.feel.fall.gravity * (up + 0.06))
		this.body.gain.put(0, 0, 0)
		this.body.velocity.x = x * vault
		this.body.velocity.z = z * vault
		this.body.start('leap')
		this.body.tell('jump', this.body.place, 1)
	}

	// One-shot airborne ledge toe-catch: if a jump barely clips under a standable lip, mantle up once.
	private toeCatch() {
		if (
			this.body.kind.foe ||
			this.body.toeCaught ||
			this.body.alt <= 0.05 ||
			this.body.act.name !== 'leap' ||
			this.body.vy > 1.6
		) {
			return
		}
		const wish = exactHypot(this.body.want.x, this.body.want.z)
		if (wish <= 0.3) return
		const x = this.body.want.x / wish
		const z = this.body.want.z / wish
		const feetY = this.body.place.y + this.body.alt
		const top = this.lipAhead(x, z, feetY)
		const gap = top - feetY
		if (gap <= 0.04 || gap > this.body.feel.climb.catch) return
		const probeX = this.body.place.x + x * 0.62
		const probeZ = this.body.place.z + z * 0.62
		if (!this.body.contact.roomy(probeX, probeZ, top - this.body.place.y)) return
		this.body.coyote = 0
		this.body.toeCaught = true
		this.body.vy = smaller(this.body.feel.climb.catchRise, Math.sqrt(2 * this.body.feel.fall.gravity * (gap + 0.14)))
		const along = this.body.velocity.x * x + this.body.velocity.z * z
		if (along < this.body.feel.climb.catchSpeed) {
			this.body.velocity.x += x * (this.body.feel.climb.catchSpeed - along)
			this.body.velocity.z += z * (this.body.feel.climb.catchSpeed - along)
		}
		this.body.tell('step', this.body.place, 0.85)
	}

	private lipAhead(x: number, z: number, feetY: number) {
		const solidLip = this.body.contact.lip(x, z, feetY, {highest: this.body.feel.climb.catch, lowest: 0.04})
		if (solidLip > 0) return feetY + solidLip
		const probeX = this.body.place.x + x * 0.58
		const probeZ = this.body.place.z + z * 0.58
		// A rising slope is not a lip: the ground must break sharply just ahead.
		const floor = this.height(probeX, probeZ, feetY + 0.52)
		if (floor - this.height(this.body.place.x + x * 0.26, this.body.place.z + z * 0.26, feetY + 0.52) < 0.4) {
			return -Infinity
		}
		if (!isFiniteNumber(floor) || floor <= feetY + 0.04 || floor > feetY + this.body.feel.climb.catch) return -Infinity
		return floor
	}

	// Onto it if one can stand there, over it if it is low and there is ground behind; earth too high to step on counts.
	private ledge(x: number, z: number, speed: number) {
		const lip = this.body.contact.ledge(x, z, {highest: this.body.feel.climb.highest, lowest: STEP, speed})
		if (lip.up > 0) {
			const over = lip.distance + 0.36
			if (Math.abs(this.ahead(x * over, z * over) - lip.up) <= 0.05) return lip.up
			return lip.up < 0.7 &&
				lip.distance < 0.5 &&
				Math.abs(this.ahead(x * 0.9, z * 0.9)) < DROP &&
				this.body.contact.roomy(this.body.place.x + x * 0.9, this.body.place.z + z * 0.9, 0)
				? lip.up
				: 0
		}
		if (
			Array.isReadonlyArrayEmpty(this.body.contact.touches) ||
			this.height(this.body.place.x + x * 0.3, this.body.place.z + z * 0.3, this.body.place.y) !== Infinity
		) {
			return 0
		}
		const high = this.ahead(x * 0.6, z * 0.6)
		return high > STEP &&
			high <= this.body.feel.climb.highest &&
			this.body.contact.roomy(this.body.place.x + x * 0.6, this.body.place.z + z * 0.6, high)
			? high
			: 0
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

	// A hero may fall as deep as he likes, if there is ground below that he can stand on.
	private get lands() {
		const floor = this.land.floor(this.body.place.x, this.body.place.z, this.body.place.y + this.body.alt)
		return !this.body.kind.foe && floor > -1e5 && floor >= this.land.water(this.body.place.x, this.body.place.z) - WADE
	}

	// The solver moves a virtual floor forty metres underneath a falling
	// body. Only its feet, never that floor, can touch the surface of the sea.
	shore(dt: number) {
		const body: Body = this.body
		if (body.dead && body.kind.foe) return

		if (body.contact.trapped) {
			this.returnToLand()
			return
		}
		const sea = this.land.water(body.place.x, body.place.z)
		if (body.alt <= 0 && body.place.y > sea + 0.08) {
			this.adrift = 0
			this.rememberShore(dt)
			return
		}
		// Shallow wadeable water (up to WADE = 0.85 m deep): keep walking/jumping without triggering deep-sea rescue.
		if (sea > -Infinity && body.place.y >= sea - WADE && body.place.y <= sea + 0.08) {
			this.adrift = 0
			return
		}
		const feet = body.place.y + body.alt + this.ride
		this.adrift =
			body.alt > 8 && this.height(body.place.x, body.place.z, body.place.y + body.alt) === -Infinity
				? this.adrift + dt
				: 0
		if (feet <= sea + 0.035) {
			this.foam.put(body.place.x, sea + 0.07, body.place.z)
			this.splash = body.time
			this.returnToLand()
		} else if (this.adrift >= 0.69) {
			this.returnToLand()
		}
	}

	private rememberShore(dt: number) {
		const body = this.body
		this.firm -= dt
		if (this.firm <= 0) {
			this.firm = 0.055
			if (this.stable(body.place.x, body.place.y, body.place.z)) this.safe.set(body.place)
		}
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
				solid => solid.y1 > y + STEP && solid.y0 < y + 1.75 && solid.away(x, z, this.gap).d < 0.48
			)
		)
	}

	// A spawn just on the lip, or a deck that has since moved away.
	private surer() {
		if (this.stable(this.safe.x, this.safe.y, this.safe.z)) return
		for (const n of Array.range(0, 9)) {
			const d = 0.65 + n * 0.55
			for (const k of Array.range(0, 15)) {
				const a = this.safe.x + d * exactCos(k * 0.3927)
				const b = this.safe.z + d * exactSin(k * 0.3927)
				const v = this.land.floor(a, b, this.safe.y + 0.6)
				if (Math.abs(v - this.safe.y) < 2 && this.stable(a, v, b)) {
					this.safe.put(a, v, b)
					return
				}
			}
		}
		if (this.land.back(this.safe)) return
		const home = this.body.kind.foe ? this.land.start.foe : this.land.start.hero
		this.safe.put(home.x, home.y, home.z)
	}

	// Do not take a damaged pose, velocity or target into another pair's step.
	home() {
		const start = this.body.kind.foe ? this.land.start.foe : this.land.start.hero
		if (!isFiniteNumber(this.safe.x + this.safe.y + this.safe.z)) return start
		this.surer()
		return {x: this.safe.x, y: this.safe.y, yaw: start.yaw, z: this.safe.z}
	}

	// Do not walk straight back over the edge on the same held stick.
	// Release, turn or jump and the guard is gone.
	private guardBank() {
		const want: Vec = this.body.want
		const place: Vec = this.body.place
		if (this.caution.y <= 0) return
		const speed = exactHypot(want.x, want.z)
		if (this.body.alt > 0 || speed < 0.1 || want.x * this.caution.x + want.z * this.caution.z < speed * 0.72) {
			this.caution.y = 0
			return
		}
		const x = place.x + this.caution.x * 1.1
		const z = place.z + this.caution.z * 1.1
		if (
			this.floor < place.y - DROP ||
			this.floor <= this.land.water(place.x, place.z) + 0.08 ||
			this.height(x, z, place.y) <= larger(place.y - 1.1, this.land.water(x, z) + 0.08)
		) {
			this.stay()
		}
	}

	private retreat() {
		const want: Vec = this.body.want
		const speed = exactHypot(want.x, want.z)
		if (this.body.kind.foe || speed < 0.1) return
		this.caution.put(want.x / speed, 1, want.z / speed)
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
		this.body.alt = 0
		this.body.vy = 0
		this.body.coyote = 0
		this.body.toeCaught = false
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
		this.deck.id = PUT
		this.deck.vx = 0
		this.deck.vy = 0
		this.deck.vz = 0
		this.safe.set(this.body.place)
		this.body.contact.forget()
		this.body.first = true
		this.body.feet.set()
	}

	private near(x: number, z: number) {
		const ref = this.slopeAt(x, z)
		const floor = this.height(x, z, larger(this.body.place.y, ref) + 0.3)
		return floor > smaller(this.body.place.y, ref) - DROP - 0.45 && floor < Infinity ? floor : -Infinity
	}

	// Where a foot will stand: flat on one tread, or turned with the slope. Past an edge it stays on this side.
	tread(foot: Foot, dt: number, options: {readonly now: boolean}) {
		const spot = this.face.put(foot.to.x, this.near(foot.to.x, foot.to.z), foot.to.z)
		for (const _ of TRIES) {
			if (spot.y > -Infinity) break
			spot.x = lerp(spot.x, this.body.place.x, 0.3)
			spot.z = lerp(spot.z, this.body.place.z, 0.3)
			spot.y = this.near(spot.x, spot.z)
		}
		if (spot.y === -Infinity) spot.y = this.body.place.y
		const s = exactSin(foot.toYaw)
		const c = exactCos(foot.toYaw)
		const length = this.body.rig.build.ball + this.body.rig.build.heel
		const go = this.clearOf(spot, {c, s, toe: this.body.rig.build.toe + 0.02}, length)
		if (go !== 0) {
			spot.x += s * go
			spot.z += c * go
			const floor = this.near(spot.x, spot.z)
			if (floor > -Infinity) spot.y = floor
		}
		foot.to.put(
			spot.x,
			options.now || foot.share > 0.8 ? spot.y : foot.to.y + (spot.y - foot.to.y) * (1 - exactExp(-dt * 40)),
			spot.z
		)
		const heel = this.near(spot.x - s * length, spot.z - c * length)
		const middle = this.near(spot.x - (s * length) / 2, spot.z - (c * length) / 2)
		const flat = Math.abs(middle - (heel + spot.y) / 2) < 0.025 && Math.abs(heel - spot.y) <= STEEP * length
		const pitch = flat ? exactAtan2(heel - spot.y, length) : 0
		// After pitching about local X, the side grade is measured in the pitched frame.
		const cross = this.near(spot.x + c * 0.1, spot.z - s * 0.1) - this.near(spot.x - c * 0.1, spot.z + s * 0.1)
		foot.level(pitch, flat && Math.abs(cross) <= STEEP * 0.2 ? exactAtan2(cross * exactCos(pitch), 0.2) : 0, dt)
	}

	private rises(spot: Vec, turned: Turned, along: number) {
		return this.near(spot.x + turned.s * along, spot.z + turned.c * along) > spot.y + 0.06 + STEEP * Math.abs(along)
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
		const ref = this.slopeAt(foot.ball.x, foot.ball.z)
		const floor = this.height(foot.ball.x, foot.ball.z, larger(this.body.place.y, ref) + 0.3)
		return floor < 1e6 && floor > smaller(this.body.place.y, ref) - DROP - 0.45 ? floor : foot.ball.y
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
		this.deck.id = tape.num(this.deck.id)
		this.deck.vx = tape.num(this.deck.vx)
		this.deck.vy = tape.num(this.deck.vy)
		this.deck.vz = tape.num(this.deck.vz)
		this.downX = tape.num(this.downX)
		this.downZ = tape.num(this.downZ)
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
		this.slipX = tape.num(this.slipX)
		this.slipZ = tape.num(this.slipZ)
		tape.vec(this.spot)
		this.whole = tape.num(this.whole)
	}
}
