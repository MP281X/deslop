// Where a body may go of where it wants to: along what it touches, round a corner, slower where the going is hard.
import {Array, Number, Struct} from 'effect'

import {exactCos, exactExp, exactHypot, exactSin} from './exact.ts'
import {clamp, larger, lerp, smaller, smooth} from './math.ts'
import type {Tape} from './tape.ts'
import {Vec} from './vector.ts'
import {Walls} from './walls.ts'
import {WIND_UNIT} from './weather.ts'

const TOUCHES = 12
const STRIDES = [0.35, 0.7, 1.0499999999999998, 1.4, 1.75, 2.1] as const
const EIGHTHS = Array.makeBy(8, index => (index * Math.PI) / 4)
// The ways round a corner, the side he slides to first, ever further back.
const TURNS = Array.makeBy(14, index => ({nth: 2 + Math.floor(index / 2), side: index % 2 === 0 ? 1 : -1}))

// How many limbs may lean at once, and beside them how many things may stand near.
export const MOST = 6

// Something the body touches, and how far it stands off there. Where it only leans on it, that gives in after a while.
export class Lean {
	at: number
	atX = 0
	atZ = 0
	firm: number
	gave = false
	t = 0
	wait = 0.3
	x: number
	z: number

	constructor(x: number, z: number, at: number, firm = 0) {
		this.at = at
		this.firm = firm
		this.x = x
		this.z = z
	}

	get gives() {
		return this.firm <= 0
	}

	faces(x: number, z: number) {
		return this.x * x + this.z * z > 0.85
	}

	give(by: number) {
		this.at -= by
	}

	// Time goes by; where he walks away from it, it lets go of him.
	age(dt: number, options: {readonly leaves: boolean}) {
		this.firm -= dt
		if (!options.leaves) return
		this.t += dt
		if (this.t > 0.2) this.give(0.25 * dt)
	}

	// He came against it once more, there, that much too near.
	again(place: Vec, by: number) {
		if (this.gave) {
			this.gave = false
			this.firm = this.wait
			this.wait = smaller(3, this.wait * 2)
		}
		this.t = 0
		this.atX = place.x
		this.atZ = place.z
		this.at = larger(this.at, place.x * this.x + place.z * this.z + by)
	}

	keep(tape: Tape) {
		this.at = tape.num(this.at)
		this.atX = tape.num(this.atX)
		this.atZ = tape.num(this.atZ)
		this.firm = tape.num(this.firm)
		this.gave = tape.flag({on: this.gave})
		this.t = tape.num(this.t)
		this.wait = tape.num(this.wait)
		this.x = tape.num(this.x)
		this.z = tape.num(this.z)
		return this
	}
}

export class Steering extends Walls {
	// The way he is pressed back, and how much.
	press = 0
	readonly pressed = new Vec()
	// Where he may go of where he wants to.
	readonly way = new Vec()
	touches: readonly Lean[] = []
	protected leans: readonly Lean[] = []
	private avoid = 0
	private readonly avoided = new Vec()
	private barred = 0
	private into = 0
	private most = -1
	private readonly round = new Vec()
	private soft = false

	// It stands firm there.
	lean(x: number, z: number) {
		this.touches = [...this.touches, new Lean(x, z, 0, Infinity)]
	}

	steer(dt: number) {
		if (this.body.kind.foe && this.falls()) this.body.want.put(0, 0, 0)
		const want = this.aside(dt)
		const speed = exactHypot(want.x, want.z)
		this.slide(want, speed, dt)
		const length = exactHypot(this.way.x, this.way.z)
		const stands = this.into > 0 && length < 0.32 * speed
		if (stands) this.way.put(0, this.way.y, 0)
		else if (this.into > 0) this.go(smaller(speed, length * 1.25) / length)
		if (!stands && length > 0.1 && this.body.alt <= 0) this.go(this.going())
		this.pushes(speed, dt, {stands})
	}

	private pushes(speed: number, dt: number, options: {readonly stands: boolean}) {
		const against = this.into > 0 && !this.body.act.on
		this.barred = against && options.stands && speed > 0.5 && this.body.alt <= 0 ? this.barred + dt : 0
		const share = options.stands ? 1 : 0.6
		const press = against ? (this.into / speed) * share : 0
		this.press += (press - this.press) * (1 - exactExp(-dt * 14))
	}

	private go(share: number) {
		this.way.x *= share
		this.way.z *= share
	}

	// An enemy stops where its next step would find nothing.
	private falls() {
		if (this.body.act.on || this.body.alt > 0 || this.body.leaps !== 0) return false
		const at: Vec = this.body.place
		const want: Vec = this.body.want
		const l = exactHypot(want.x, want.z)
		if (l <= 0.3) return false
		return this.body.ground.height(at.x + (want.x / l) * 0.6, at.z + (want.z / l) * 0.6, at.y) < Number.decrement(at.y)
	}

	// Pushing on at a corner or the end of a wall, he goes round it if the way on is free again within a step or two.
	// Before a long wall he stands.
	private aside(dt: number) {
		const want: Vec = this.body.want
		const speed = exactHypot(want.x, want.z)
		if (speed < 0.5 || this.body.act.on || this.body.alt > 0) {
			this.avoid = 0
			return want
		}
		const x = want.x / speed
		const z = want.z / speed
		if (this.avoid > 0) {
			this.avoid -= dt
			if (x * this.avoided.x + z * this.avoided.z > 0.7 && this.room(this.body.place, x, z, 0.5) < 0.5) {
				return this.round.scale(speed / exactHypot(this.round.x, this.round.z))
			}
			this.avoid = 0
		}
		if (this.barred < 0.2) return want
		this.barred = 0
		return this.goRound(x, z, speed) ? this.round : want
	}

	private goRound(x: number, z: number, speed: number) {
		const side = this.pressed.x * z - this.pressed.z * x > 0 ? -1 : 1
		const ways = Array.map(TURNS, turn => {
			const angle = (turn.nth * (turn.side * side) * Math.PI) / 12
			const wx = x * exactCos(angle) + z * exactSin(angle)
			const wz = z * exactCos(angle) - x * exactSin(angle)
			return {free: this.room(this.body.place, wx, wz, 2.1), x: wx, z: wz}
		})
		return Array.some(STRIDES, d =>
			Array.some(ways, way => {
				this.place.put(this.body.place.x + way.x * d, 0, this.body.place.z + way.z * d)
				if (way.free < d - 0.01 || this.room(this.place, x, z, 0.6) < 0.6) return false
				this.round.put(way.x * speed, 0, way.z * speed)
				this.avoid = 0.15 + (d / speed) * 1.6
				this.avoided.put(x, 0, z)
				return true
			})
		)
	}

	// Along what he touches. Where only his own lean on something is in the way, that gives in.
	private slide(want: Vec, speed: number, dt: number) {
		this.way.set(want)
		this.into = 0
		this.most = -1
		this.soft = false
		if (this.free(want.x, want.z, speed)) return
		this.along(want, speed)
		if (this.most >= 0.1 * speed * speed || !Array.some(this.touches, Struct.get('gives'))) return
		this.soft = true
		if (this.free(want.x, want.z, speed)) {
			this.way.set(want)
			this.into = 0
			this.most = speed * speed
		} else {
			this.along(want, speed)
		}
		if (this.most > 0.1 * speed * speed) this.giveIn(2 * dt)
	}

	private giveIn(by: number) {
		for (const touch of this.touches) {
			if (touch.gives && this.way.x * touch.x + this.way.z * touch.z < 0) {
				touch.give(by)
				touch.gave = true
			}
		}
	}

	private free(x: number, z: number, speed: number) {
		return Array.every(
			this.touches,
			touch => (this.soft && touch.gives) || !(x * touch.x + z * touch.z < -0.02 * speed)
		)
	}

	// Along the one of the things he touches that leaves the most of the way.
	private along(want: Vec, speed: number) {
		this.way.put(0, this.way.y, 0)
		this.into = 0
		for (const touch of this.touches) if (!(this.soft && touch.gives)) this.follow(touch, want, speed)
	}

	private follow(touch: Lean, want: Vec, speed: number) {
		const d = want.x * touch.x + want.z * touch.z
		if (d >= 0) return
		if (-d > this.into) {
			this.into = -d
			this.pressed.put(touch.x, 0, touch.z)
		}
		const x = want.x - touch.x * d
		const z = want.z - touch.z * d
		const left = x * want.x + z * want.z
		if (left > this.most && this.free(x, z, speed)) {
			this.most = left
			this.way.put(x, this.way.y, z)
		}
	}

	// What is left of his speed on slopes, in shallow water, on slick rain slopes and in exposed cliff/bridge wind
	// (fading cleanly to neutral in combat).
	private going() {
		const flat = exactHypot(this.way.x, this.way.z)
		const dx = this.way.x / flat
		const dz = this.way.z / flat
		const grade = dx * this.body.ground.rail.x + dz * this.body.ground.rail.z
		// A horizontal metre costs hypot(1, grade) metres along the ascent.
		const tangent = grade > 0 ? 1 / exactHypot(1, grade) : 1
		if (this.body.kind.foe) return tangent * (1 - 0.15 * smooth(grade, 0.12, 0.5))
		const env: number = this.body.envBlend
		const slope =
			grade >= 0
				? 1 - (0.15 + 0.1 * this.body.slickness) * smooth(grade, 0.12, 0.5) * larger(env, smooth(grade, 0.42, 0.58))
				: 1 + (0.11 + 0.05 * this.body.slickness) * smooth(-grade, 0.12, 0.5) * env
		const deep = this.body.waterDepth - this.body.alt
		const water = deep > 0.04 ? lerp(1, lerp(0.89, 0.51, smooth(deep, 0.04, 0.8)), env) : 1
		// Purely scalar tailwind/headwind along movement direction — zero lateral push near ledges.
		const wind =
			1 + 0.05 * (dx * WIND_UNIT.x + dz * WIND_UNIT.z) * this.body.exposure * (0.45 + 0.55 * this.body.windGust) * env
		return tangent * slope * water * (grade > 0 ? smaller(1, wind) : wind)
	}

	// Who reels at an edge catches himself on this side of it: wherever a knee or a foot would find nothing, or a wall, he
	// is drawn away from.
	inwards(dt: number) {
		const at: Vec = this.body.place
		const speed: Vec = this.body.velocity
		const rest = exactHypot(speed.x, speed.z) / (2 * this.body.act.def.grip)
		const x = at.x + speed.x * rest
		const z = at.z + speed.z * rest
		const far = 0.62
		this.round.put(0, 0, 0)
		for (const turn of EIGHTHS) {
			const s = exactSin(this.body.yaw + turn)
			const c = exactCos(this.body.yaw + turn)
			if (this.body.ground.height(x + s * far * this.body.k, z + c * far * this.body.k, at.y + 0.5) < at.y - 0.42) {
				this.round.x -= s
				this.round.z -= c
			}
		}
		if (exactHypot(this.round.x, this.round.z) < 0.3) this.wallBehind()
		const length = exactHypot(this.round.x, this.round.z)
		if (length < 0.02) return
		this.round.x /= length
		this.round.z /= length
		const along = speed.x * this.round.x + speed.z * this.round.z
		speed.add(this.round, clamp((length < 0.3 ? length * 8 : 2.4) - along, 0, 26 * dt))
	}

	// Nor does he go down with a wall where his hind foot has to be: he comes off it by what the foot lacks.
	private wallBehind() {
		this.round.put(0, 0, 0)
		this.body.local(this.place, (this.body.act.def.kneel === 0 ? 0.17 : -0.17) * this.body.k, -0.66 * this.body.k)
		for (const solid of this.close) {
			const way = solid.away(this.body.place.x + this.place.x, this.body.place.z + this.place.z, this.out)
			const lacks = 0.16 * this.body.k - way.d
			if (lacks > larger(0.02, exactHypot(this.round.x, this.round.z)) && !this.over(solid, this.body.alt)) {
				this.round.put(way.x * lacks, 0, way.z * lacks)
			}
		}
	}

	override keep(tape: Tape) {
		this.avoid = tape.num(this.avoid)
		tape.vec(this.avoided)
		this.barred = tape.num(this.barred)
		this.press = tape.num(this.press)
		tape.vec(this.pressed)
		tape.vec(this.round)
		tape.vec(this.way)
		const leans = tape.num(this.leans.length)
		const all = Array.makeBy(MOST, index => (this.leans[index] ?? new Lean(0, 0, 0)).keep(tape))
		this.leans = Array.take(all, leans)
		const touches = tape.num(smaller(this.touches.length, TOUCHES))
		const every = Array.makeBy(TOUCHES, index => this.keepTouch(tape, this.touches[index] ?? new Lean(0, 0, 0)))
		this.touches = Array.take(every, touches)
		super.keep(tape)
	}

	// Which of his leans it is, or one more than there are where it stands firm.
	private keepTouch(tape: Tape, touch: Lean) {
		const x = tape.num(touch.x)
		const z = tape.num(touch.z)
		const nth = tape.num(Array.takeWhile(this.leans, lean => lean !== touch).length)
		return this.leans[nth] ?? new Lean(x, z, 0, Infinity)
	}
}
