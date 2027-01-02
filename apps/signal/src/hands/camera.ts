import {Array, Function, Number, Option, Order, Predicate, Struct, pipe} from 'effect'

import {feel} from './feel.ts'
import {Framing, bearing} from './framing.ts'
import type {Player} from './hands.ts'
import {Room} from './room.ts'
import {Sight} from './sight.ts'
import {SubjectPose} from './subject.ts'
import type {Framed, Standing} from './subject.ts'
import {Swing, share} from './swing.ts'
import {Tracking} from './tracking.ts'

import type {CameraTuple} from '#render/engine.ts'
import type {Land, SpawnPoint} from '#rules/land.ts'
import {RAD, clamp, larger, lerp, smaller, smooth} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

// Which of his shoulders the eye looks over, -1 or 1: gone round him it changes, or the two would stand further apart.
function side(round: number) {
	return 1 - 2 * smooth(round, 0, 30 * RAD)
}

export class Camera {
	readonly view = new Framing()
	readonly track: Tracking
	readonly sight: Sight
	// 0 to 1: the page fades to ink, and he is drawn through what hides him.
	ink = 0
	behind = 0
	// 0 to 1: he is locked on.
	shoulder = 0

	private readonly room: Room
	private readonly start: SpawnPoint
	private readonly swing = new Swing()
	private readonly local = new SubjectPose()
	private readonly foe = new SubjectPose()
	private returned = Option.none<number>()
	private opening = 0

	// The height he is followed at, and how fast it changes.
	private height = 0
	private rise = 0
	// Seconds the shelf is still looked over.
	private shore = 0
	// Metres behind him with nothing in the way, as he stands and with the swing, where the eye is then, and where it is now.
	private length = feel.camera.arm.length
	private whole = feel.camera.arm.length
	private readonly delta = new Vec()
	private arm = feel.camera.arm.length
	// How near a wall may push it.
	private shortest = feel.camera.arm.shortest
	// Seconds since anything last pushed the eye in.
	private clear = 0
	// 0 to 1: there is no room round him.
	private tight = 0
	// Metres of air over his head.
	private headroom = feel.camera.roof.room
	// How far round him there is room for the arm in a fight, in radians, and since when it is too short where it is.
	private round = 0
	private cramped = 0
	// Seconds since he fought somebody.
	private since = 9
	// Radians it looks aside, so that he and who he fights are both in the picture.
	private both = 0
	// Radians it looks further down after him.
	private after = 0
	// Metres the eye is further off for who is tall.
	private tall = 0
	// The arm before it is turned: metres beside him, up, and behind.
	private readonly beam = new Vec()
	private readonly way = new Vec()
	private readonly nearest = new Vec()
	private readonly next = new Vec()

	constructor(land: Land) {
		this.room = new Room(land)
		this.sight = new Sight(this.room, this.view)
		this.start = land.start.hero
		this.track = new Tracking(this.sight, this.view, this.start.yaw)
		this.face(this.start.yaw)
	}

	// A map cut or explicit teleport has a new heading and no spring history.
	face(yaw: number) {
		this.returned = Option.none()
		this.track.reset(yaw)
		if (yaw === this.start.yaw) this.track.pitch = feel.camera.opening.pitch
	}

	step(
		seconds: number,
		player: Option.Option<Player>,
		page: {readonly aspect: number; readonly calm: boolean; readonly standing: readonly Standing[]}
	) {
		Option.map(player, one => {
			this.view.aspect = page.aspect
			this.follow(one, clamp(seconds, 0, 0.05), page)
		})
		return [
			this.view.eye.x,
			this.view.eye.y,
			this.view.eye.z,
			this.view.yaw,
			this.view.pitch,
			this.view.fov
		] as const satisfies CameraTuple
	}

	private lookUp(one: Player, options: {readonly reset: boolean}) {
		this.room.land = one.me.land
		const close = Option.exists(one.me.land.fort, fort => fort.active && fort.deck.at.distance(one.me.place) < 105)
		const rise = one.me.rider.part === 0 || one.me.rider.part === 3 ? -8 : -42
		this.track.limit = (close ? rise : feel.camera.pitch.up) * RAD
		this.track.pitch = larger(this.track.pitch, this.track.limit)
		if (options.reset && close && one.me.rider.part < 0) {
			this.track.pitch = -0.35
		}
	}

	private follow(one: Player, dt: number, page: {readonly calm: boolean; readonly standing: readonly Standing[]}) {
		const hero = this.local.read(one.me, page.standing)
		const reset = !Option.contains(this.returned, hero.ground.returned)
		if (reset && Option.isSome(this.returned)) {
			this.track.reset(one.me.yaw)
			this.opening = 0.38
		}
		this.lookUp(one, {reset})
		this.returned = Option.some(hero.ground.returned)
		// Close before the last downed tick. Reopen only after the new pose
		// and the new eye are together, never flying between the two places.
		this.ink = larger(smooth(one.untilRise, 0.32, 0.05), smooth(this.opening, 0, 0.32))
		this.opening = larger(0, this.opening - dt)

		const target = Option.map(this.track.lock, body => this.foe.read(body, page.standing))
		this.track.follow(hero, target, dt)
		if (reset) {
			this.swing.cut(hero)
			this.since = 9
		} else if (Option.isSome(this.track.lock)) {
			this.swing.rest(hero, dt)
		} else {
			this.swing.step(hero, dt, {calm: page.calm, manual: this.track.manual})
		}
		this.beside(target, dt, {reset})
		// Keep the bridge and the arch together on the narrow screen.
		this.view.fov = feel.camera.fov.rest * RAD + this.swing.fov + 20 * clamp((1.22 - this.view.aspect) * 1.9) * RAD

		const pitch = this.aim(hero, dt, {reset})
		const state = {dt, reset}
		this.foresee(hero)
		this.room.flies = hero.alt > 0 && Math.hypot(hero.velocity.x, hero.velocity.z) > feel.camera.rope.from
		this.room.climbs(this.delta, this.next, reset ? 9 : dt)
		this.reach(hero, dt, {reset})
		this.arm = this.room.settle(this.view.eye, this.delta, this.arm, this.whole)
		const turns = this.room.beside(this.view.eye, this.delta, reset ? 9 : dt)
		// Both of them stand round the middle of the picture. What he asks still goes by the line between them.
		const down = pitch + this.close * feel.camera.arm.tilt * RAD
		this.under(hero, {down, most: this.lowest(target)}, state)
		const yaw = this.track.yaw + turns + this.shoulder * side(this.track.aside) * feel.lock.shoulder.turns * RAD
		this.pair(hero, target, {dt, reset, yaw})
		this.view.look(bearing(yaw + this.both), -down - this.after)
		this.protect(hero, dt, {reset})
		this.sight.step(target, dt)
		this.dodge(hero, target, dt)
	}

	// Neither of them leaves the picture at its sides, however far round him the eye stands: it looks between them.
	private pair(
		hero: Framed,
		target: Option.Option<Framed>,
		state: {readonly dt: number; readonly reset: boolean; readonly yaw: number}
	) {
		const eye: Vec = this.view.eye
		function off(at: Vec) {
			return bearing(Math.atan2(at.x - eye.x, at.z - eye.z) - state.yaw)
		}
		const half: number = this.half
		const him = off(hero.rig.chest.at)
		const looks = Option.match(target, {
			onNone: Function.constant(0),
			onSome: foe => {
				const other = him + bearing(off(foe.rig.chest.at) - him)
				const from = larger(him, other) - half
				const to = smaller(him, other) + half
				return from > to ? (from + to) / 2 : clamp(0, from, to)
			}
		})
		this.both += (looks - this.both) * (state.reset ? 1 : share(state.dt, feel.lock.both.rate))
	}

	// With a wall behind him it goes round him to where the arm fits, and back once there is room again. Without a fight he
	// looks where he likes.
	private dodge(hero: Framed, target: Option.Option<Framed>, dt: number) {
		const foe = Option.getOrUndefined(target)
		if (Predicate.isUndefined(foe)) {
			this.round = 0
			this.cramped = 0
			this.track.aside = 0
			return
		}
		const line = Math.atan2(foe.place.x - hero.place.x, foe.place.z - hero.place.z)
		const ways: typeof feel.lock.round = feel.lock.round
		const here = this.lacks(hero, foe, {line, round: this.round})
		const home = this.round !== 0 && this.free(line, 0) >= ways.back
		this.cramped = here === 0 && !home ? 0 : this.cramped + dt
		if (this.cramped > ways.after) {
			this.cramped = 0
			const best = pipe(
				ways.turns,
				Array.map(turn => ({lacks: this.costs(hero, foe, {line, turn}), round: turn * RAD})),
				Option.liftPredicate(Array.isArrayNonEmpty),
				Option.map(
					Array.min(Order.mapInput(Number.Order, (way: {readonly lacks: number; readonly round: number}) => way.lacks))
				),
				Option.filter(way => here - way.lacks > ways.better),
				Option.match({onNone: Function.constant(this.round), onSome: Struct.get('round')})
			)
			this.round = home ? 0 : best
		}
		this.track.aside += (this.round - this.track.aside) * share(dt, ways.rate)
	}

	// Metres of the arm that are free if it goes that far round him.
	private free(line: number, round: number) {
		return this.whole * this.room.clear(this.boom(this.way, line + round, side(round)))
	}

	// What going there costs, in degrees round him. Where it would only just fit is no place to go: his next step puts the
	// wall before it again.
	private costs(hero: Framed, foe: Framed, way: {readonly line: number; readonly turn: number}) {
		const ways: typeof feel.lock.round = feel.lock.round
		return (
			Array.reduce(ways.beside, 0, (most, by) =>
				larger(most, this.lacks(hero, foe, {line: way.line, round: (way.turn + by) * RAD}))
			) +
			Math.abs(way.turn * RAD) * ways.shy
		)
	}

	// What is wrong with the view from there: the share of the arm that is missing, and how much wider than the picture
	// the two of them stand apart.
	private lacks(hero: Framed, foe: Framed, way: {readonly line: number; readonly round: number}) {
		const free = this.free(way.line, way.round)
		const eye = this.way.scale(free / this.whole).add(this.room.at)
		const apart = bearing(
			Math.atan2(foe.place.x - eye.x, foe.place.z - eye.z) - Math.atan2(hero.place.x - eye.x, hero.place.z - eye.z)
		)
		const least: number = feel.lock.round.least
		const both = 2 * this.half
		return larger(0, least - free) / least + larger(0, Math.abs(apart) - both) / both
	}

	// Where the eye is from him, over one of his shoulders.
	private boom(out: Vec, orbit: number, shoulder: number) {
		const beside = this.beam.x * shoulder
		return out.put(
			this.beam.z * Math.sin(orbit) - beside * Math.cos(orbit),
			this.beam.y,
			this.beam.z * Math.cos(orbit) + beside * Math.sin(orbit)
		)
	}

	// How far from its middle, in radians, somebody still stands well in the picture.
	private get half() {
		return Math.atan(Math.tan(this.view.fov / 2) * this.view.aspect) * feel.lock.both.share
	}

	// Beside his shoulder and back from who is tall, as long as he fights him.
	private beside(target: Option.Option<Framed>, dt: number, state: {readonly reset: boolean}) {
		const part = state.reset ? 1 : share(dt, feel.lock.shoulder.rate)
		const tall = Option.match(target, {
			onNone: Function.constant(0),
			onSome: foe => clamp((foe.top - feel.lock.tall.from) * feel.lock.tall.back, 0, feel.lock.tall.most)
		})
		this.since = Option.isSome(target) ? 0 : this.since + dt
		this.shoulder += ((this.since < feel.lock.shoulder.lasts ? 1 : 0) - this.shoulder) * part
		this.tall += (tall - this.tall) * part
	}

	// Between walls and under roofs the eye may come right behind him.
	private squeeze(hero: Framed, dt: number, state: {readonly reset: boolean}) {
		this.headroom = this.room.headroom(hero.rig.head.at, feel.camera.roof.room)
		const roofed = this.headroom < feel.camera.roof.room
		const walled = this.whole * this.room.stop < feel.camera.arm.shortest
		const goes = walled ? feel.camera.roof.wall : feel.camera.roof.in
		const by = roofed || walled ? goes : -feel.camera.roof.out
		this.tight = clamp(this.tight + by * (state.reset ? 1 : dt))
	}

	// Where he is held in the picture, and where the eye would be with nothing in the way.
	private aim(hero: Framed, dt: number, state: {readonly reset: boolean}) {
		const level = hero.place.y + larger(0, hero.alt) + hero.ground.ride
		this.lift(level, dt, state)
		// Pull back from the establishing shot as he walks into the fight.
		const close = smooth(
			Math.hypot(hero.place.x - this.start.x, hero.place.z - this.start.z),
			feel.camera.opening.to,
			feel.camera.opening.from
		)
		const wading = this.wading(hero, level, dt, state)
		this.room.at.put(
			hero.place.x + this.swing.ahead.x,
			this.height +
				feel.camera.height.above +
				this.swing.dip -
				wading * 0.29 +
				this.swing.lift +
				this.close * smaller(feel.camera.arm.over, this.headroom),
			hero.place.z + this.swing.ahead.z
		)
		this.length = feel.camera.arm.length - close * feel.camera.opening.closer * (1 - wading)
		this.whole = this.length + this.swing.back + this.tall
		this.view.arm = this.whole
		this.squeeze(hero, dt, state)
		this.shortest = lerp(feel.camera.arm.shortest, feel.camera.arm.tight, smooth(this.tight, 0, 1)) + wading * 1.32
		const pitch = clamp(
			this.track.pitch + this.swing.pitch + wading * 0.46,
			this.track.limit,
			feel.camera.pitch.down * RAD
		)
		// Offset the boom, not the aim: movement and lock-on keep their bearings.
		const orbit =
			this.track.yaw + close * (1 - wading) * feel.camera.opening.aside * smaller(1, this.view.aspect ** 2 / 1.52)
		this.beam.put(
			this.shoulder *
				lerp(feel.lock.shoulder.narrow, feel.lock.shoulder.wide, clamp((this.view.aspect - 0.7) * 1.3)) *
				lerp(1, feel.lock.shoulder.tight, this.tight),
			this.whole * Math.sin(pitch),
			-this.whole * Math.cos(pitch)
		)
		this.boom(this.delta, orbit, side(this.track.aside))
		return pitch
	}

	// 0 to 1: so close behind him his back is all there is to see, unless it goes up and looks down past him.
	private get close() {
		return clamp((feel.camera.arm.shortest - this.arm) / (feel.camera.arm.shortest - feel.camera.arm.least)) ** 2
	}

	// How far down it may look so that who he fights stays in the upper half of the picture.
	private lowest(target: Option.Option<Framed>) {
		const most = feel.camera.pitch.most * RAD
		return Option.match(target, {
			onNone: Function.constant(most),
			onSome: foe => smaller(most, this.below(foe.rig.chest.at) + feel.lock.tilt.keeps * this.view.fov)
		})
	}

	// Radians under the eye.
	private below(at: Vec) {
		const eye: Vec = this.view.eye
		return Math.atan2(eye.y - at.y, Math.hypot(at.x - eye.x, at.z - eye.z))
	}

	// Over a ledge he falls out of the picture at once: it looks after him as far down as it has to. In a fight it does so
	// only as far as it still sees both, or he would be all there is to see.
	private under(
		hero: Framed,
		look: {readonly down: number; readonly most: number},
		state: {readonly dt: number; readonly reset: boolean}
	) {
		const him = this.below(hero.rig.chest.at) - feel.camera.pitch.keeps * this.view.fov
		const by = smaller(larger(look.down, him), look.most) - look.down
		this.after += (by - this.after) * (state.reset ? 1 : share(state.dt, feel.camera.pitch.after))
	}

	// Exact solution of a critically damped spring, vertical only.
	private lift(level: number, dt: number, state: {readonly reset: boolean}) {
		if (state.reset) {
			this.height = level
			this.rise = 0
		}
		const gap = this.height - level
		const decay = Math.exp(-feel.camera.height.rate * dt)
		const slope = this.rise + feel.camera.height.rate * gap
		this.height = level + clamp((gap + slope * dt) * decay, -feel.camera.height.most, feel.camera.height.most)
		this.rise = (this.rise - feel.camera.height.rate * slope * dt) * decay
	}

	// The shelf can hide both boots after a deep-water return. Keep looking
	// over its lip until the player walks or turns the camera away.
	private wading(hero: Framed, level: number, dt: number, state: {readonly reset: boolean}) {
		const over = level - this.room.land.water(hero.place.x, hero.place.z)
		if (state.reset && hero.ground.returned >= 0) {
			this.shore = 1.75
		} else if (state.reset) {
			this.shore = 0
		} else if (this.track.manual || Math.hypot(hero.velocity.x, hero.velocity.z) > 0.1) {
			this.shore = larger(0, this.shore - dt)
		}
		return larger(smooth(this.height - level + over, 0.15, -0.7) * 0.3, smooth(this.shore, 0, 1.4) * 0.83)
	}

	// Where he is held in a moment, on his way or in his fall.
	private foresee(hero: Framed) {
		const t: number = feel.camera.foresees
		const falls = hero.alt > 0 ? hero.vy * t - 0.5 * feel.camera.falls * t * t : 0
		const x = this.room.at.x + hero.velocity.x * t
		const z = this.room.at.z + hero.velocity.z * t
		const floor = this.room.land.ground(x, z) + feel.camera.height.above
		this.next.put(x, larger(floor, this.room.at.y + falls), z)
	}

	// A hillside can force us closer than a wall. Start braking for
	// it at the same speed, before the lens reaches the ground.
	private reach(hero: Framed, dt: number, state: {readonly reset: boolean}) {
		const room = this.whole * this.room.reach(this.delta, this.next, dt)
		// With a wall right behind him nothing keeps it from going in, or it would stay in the wall.
		const wall = clamp(this.room.stop * this.whole, feel.camera.arm.least, this.shortest)
		const shortest = smaller(this.room.shortest, lerp(this.shortest, wall, smooth(this.tight, 0.6, 1)))
		const reach = larger(shortest, room)
		// What already hides him is passed at once, what only comes near him is not worth a jolt.
		const eye = this.nearest.sum(this.room.at, this.delta, this.arm / this.whole)
		const limit = dt * (this.sight.covered(hero, eye) ? feel.camera.clear.hidden : feel.camera.clear.most)
		if (state.reset) {
			this.clear = 0
			this.arm = reach
		} else if (reach <= this.arm) {
			this.clear = 0
			const brake = (this.arm - reach) * share(dt, feel.camera.clear.in)
			const contact = this.arm - larger(shortest, this.room.stop * this.whole)
			this.arm -= smaller(limit, larger(brake, contact))
		} else {
			this.clear += dt
			this.arm += smaller(limit, (reach - this.arm) * share(dt, this.opens))
		}
	}

	// How fast it goes out again.
	private get opens() {
		// It has gone round him for more room, and takes it.
		if (Math.abs(this.track.aside) > 0.1) return feel.lock.round.out
		// What he swings past is behind him at once.
		if (this.room.flies) return feel.camera.rope.out
		return this.clear > feel.camera.clear.wait ? feel.camera.clear.out : 0
	}

	// While the spring is still coming in, only show ink if even the
	// shortest arm would leave him hidden. A passing corner does not qualify.
	private protect(hero: Framed, dt: number, state: {readonly reset: boolean}) {
		const close = this.arm <= feel.camera.arm.shortest
		// In a fall behind a lip he is out of sight until he lands.
		const hidden =
			(close || this.whole * this.room.stop <= feel.camera.arm.shortest) &&
			this.sight.covered(hero, this.view.eye) &&
			(close ||
				hero.alt > 0 ||
				this.sight.covered(hero, this.nearest.sum(this.room.at, this.delta, feel.camera.arm.shortest / this.whole)))
		if (state.reset) this.behind = hidden ? 1 : 0
		else this.behind = clamp(this.behind + dt * (hidden ? 20 : -12))
	}
}
