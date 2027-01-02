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

// An arm as it is asked: metres beside him, and radians round him and down.
type Posed = {readonly beside: number; readonly orbit: number; readonly pitch: number}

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
	// Metres a second it comes in, to be there before the wall is.
	private brakes = 0
	// How near a wall may push it.
	private shortest = feel.camera.arm.shortest
	// Seconds since anything last pushed the eye in.
	private clear = 0
	// 0 to 1: there is no room round him.
	private tight = 0
	// 0 to 1: he is under a roof.
	private roofed = 0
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
	// Radians the arm leans up or down where it would be too short as it is asked, and where it is on its way to.
	private readonly bend = {pitch: 0, to: 0}
	// Which shoulder it looks over, on its way from one to the other.
	private flank = 1
	// Where the arm points in this picture, metres beside him and in radians, and how fast it turns and tilts.
	private readonly pose = {beside: 0, heading: 0, pitch: 0, tilting: 0, turning: 0}
	// The arm before it is turned: metres beside him, up, and behind.
	private readonly beam = new Vec()
	private readonly anchor = new Vec()
	private readonly want = new Vec()
	private readonly way = new Vec()
	private readonly nearest = new Vec()
	private readonly next = new Vec()

	constructor(land: Land) {
		this.room = new Room(land)
		this.sight = new Sight(land, this.room, this.view)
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

	private follow(one: Player, dt: number, page: {readonly calm: boolean; readonly standing: readonly Standing[]}) {
		const hero = this.local.read(one.me, page.standing)
		const reset = !Option.contains(this.returned, hero.ground.returned)
		if (reset && Option.isSome(this.returned)) {
			this.track.reset(one.me.yaw)
			this.opening = 0.38
		}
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
		const locked = Option.isSome(target)
		const down = pitch + this.close * feel.camera.arm.tilt * RAD
		const yaw = this.track.yaw + turns + this.shoulder * this.flank * feel.lock.shoulder.turns * RAD
		this.under(hero, {down, locked, most: this.lowest(target), yaw}, state)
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
		if (this.shoulder > 0.01) {
			// Where the two of them only just fit, he stands right at the edge. Beside the lens every step would throw it round.
			const far = Math.hypot(hero.rig.chest.at.x - eye.x, hero.rig.chest.at.z - eye.z)
			const edge =
				(half / feel.lock.both.share) * (Option.isSome(target) ? 0.97 : 0.88) + Math.PI * smooth(far, 0.7, 0.3)
			this.both = clamp(this.both, him - edge, him + edge)
		}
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
		const goesUnder = roofed ? feel.camera.roof.in : -feel.camera.roof.out
		this.roofed = clamp(this.roofed + goesUnder * (state.reset ? 1 : dt))
	}

	// Where he is held in the picture, and where the eye would be with nothing in the way.
	private aim(hero: Framed, dt: number, state: {readonly reset: boolean}) {
		const level = hero.place.y + larger(0, hero.alt) + hero.ground.ride
		this.lift(level, dt, state)
		this.anchor.put(hero.place.x, level + 1.25, hero.place.z)
		this.room.gather(this.anchor, dt)
		// Pull back from the establishing shot as he walks into the fight.
		const close = smooth(
			Math.hypot(hero.place.x - this.start.x, hero.place.z - this.start.z),
			feel.camera.opening.to,
			feel.camera.opening.from
		)
		const wading = this.wading(hero, level, dt, state)
		this.length = feel.camera.arm.length - close * feel.camera.opening.closer * (1 - wading)
		const open = this.length + this.swing.back + this.tall
		const under = feel.camera.inside.length + feel.camera.inside.fights * this.shoulder + this.tall
		this.whole = lerp(open, smaller(open, under), smooth(this.roofed, 0, 1))
		this.view.arm = this.whole
		this.squeeze(hero, dt, state)
		const leads = smooth(this.arm, feel.camera.arm.tight, feel.camera.arm.shortest) * (1 - this.tight)
		this.want.put(
			hero.place.x + this.swing.ahead.x * leads,
			this.height + feel.camera.height.above + this.swing.dip - wading * 0.29 + this.swing.lift,
			hero.place.z + this.swing.ahead.z * leads
		)
		this.room.place(this.anchor, this.want)
		this.shortest = lerp(feel.camera.arm.shortest, feel.camera.arm.tight, smooth(this.tight, 0, 1)) + wading * 1.32
		const asked = clamp(
			this.track.pitch + this.swing.pitch + wading * 0.46,
			feel.camera.pitch.up * RAD,
			feel.camera.pitch.down * RAD
		)
		// Offset the boom, not the aim: movement and lock-on keep their bearings.
		const orbit =
			this.track.yaw + close * (1 - wading) * feel.camera.opening.aside * smaller(1, this.view.aspect ** 2 / 1.52)
		const beside =
			this.shoulder *
			lerp(feel.lock.shoulder.narrow, feel.lock.shoulder.wide, clamp((this.view.aspect - 0.7) * 1.3)) *
			lerp(1, feel.lock.shoulder.tight, this.tight) *
			smaller(1, this.whole / feel.camera.arm.length)
		this.lean({beside, orbit, pitch: asked}, dt, state)
		const pitch = asked + this.bend.pitch
		this.raise(beside, pitch)
		const flank = (side(this.track.aside) - this.flank) * (state.reset ? 1 : share(dt, feel.lock.shoulder.flank))
		const swaps = state.reset ? 2 : dt * feel.lock.shoulder.swaps
		this.flank += clamp(flank, -swaps, swaps)
		this.boom(this.delta, orbit, this.flank)
		const each = larger(dt, 1e-3)
		this.pose.turning = state.reset ? 0 : bearing(orbit - this.pose.heading) / each
		this.pose.tilting = state.reset ? 0 : (pitch - this.pose.pitch) / each
		this.pose.beside = beside
		this.pose.heading = orbit
		this.pose.pitch = pitch
		return pitch
	}

	private raise(beside: number, pitch: number) {
		this.beam.put(beside, this.whole * Math.sin(pitch), -this.whole * Math.cos(pitch))
	}

	// Where a wall, a stair or a ceiling leaves too little behind him, the arm leans up or down to where it fits, and back
	// once there is room again. It never goes round him by itself: that would turn against his thumb.
	private lean(way: Posed, dt: number, state: {readonly reset: boolean}) {
		const ways: typeof feel.camera.bend = feel.camera.bend
		// Under the open sky his lock goes round him instead.
		const rounds = Option.isSome(this.track.lock) && this.roofed < feel.camera.inside.from
		this.bend.to = this.room.flies || rounds || this.strain(way, 0) <= ways.better ? 0 : this.leans(way)
		// The nearer it is to him, the sooner.
		const hurries = 1 + 2 * this.close
		const most = state.reset ? 9 : dt * ways.most * hurries
		const part = state.reset ? 1 : share(dt, ways.rate * hurries)
		this.bend.pitch += clamp((this.bend.to - this.bend.pitch) * part, -most, most)
	}

	// Where it leans, and where it would better.
	private leans(way: Posed) {
		const ways: typeof feel.camera.bend = feel.camera.bend
		return Array.reduce(
			ways.tilts,
			{by: this.bend.to, strain: this.strain(way, this.bend.to) - ways.better},
			(best, tilt) => {
				const by = tilt * RAD - way.pitch
				// What is too far from where he looks is not worth a look.
				if (Math.abs(by) * ways.shy >= best.strain) return best
				const strain = this.strain(way, by)
				return strain < best.strain ? {by, strain} : best
			}
		).by
	}

	// The share of the arm that is missing there, or on the way there, and how far that is from where he looks.
	private strain(way: Posed, by: number) {
		const ways: typeof feel.camera.bend = feel.camera.bend
		const free = smaller(this.leaned(way, by), this.leaned(way, (by + this.bend.pitch) / 2) + ways.passes)
		return larger(0, ways.least - free) / ways.least + Math.abs(by) * ways.shy
	}

	// Metres of the arm that fit, leaned by so much.
	private leaned(way: Posed, by: number) {
		this.raise(way.beside, way.pitch + by)
		return this.whole * this.room.clear(this.boom(this.way, way.orbit, this.flank))
	}

	// 0 to 1: so close behind him his back is all there is to see, unless it goes up and looks down past him.
	private get close() {
		return clamp((feel.camera.arm.shortest - this.arm) / (feel.camera.arm.shortest - feel.camera.arm.least)) ** 2
	}

	// How far down it may look so that who he fights stays in the upper half of the picture.
	private lowest(target: Option.Option<Framed>) {
		const most = (Option.isNone(target) && this.arm < 0.45 ? 72 : feel.camera.pitch.most) * RAD
		return Option.match(target, {
			onNone: Function.constant(most),
			onSome: foe => smaller(most, this.below(foe.rig.chest.at) + feel.lock.tilt.keeps * this.view.fov)
		})
	}

	// Radians under the eye along the view heading.
	private below(at: Vec) {
		const eye: Vec = this.view.eye
		return Math.atan2(eye.y - at.y, Math.hypot(at.x - eye.x, at.z - eye.z))
	}

	// Over a ledge he falls out of the picture at once: it looks after him as far down as it has to. In a fight it does so
	// only as far as it still sees both, or he would be all there is to see.
	private under(
		hero: Framed,
		look: {readonly down: number; readonly locked: boolean; readonly most: number; readonly yaw: number},
		state: {readonly dt: number; readonly reset: boolean}
	) {
		const eye: Vec = this.view.eye
		const ahead =
			(hero.rig.chest.at.x - eye.x) * Math.sin(look.yaw) + (hero.rig.chest.at.z - eye.z) * Math.cos(look.yaw)
		const chest = Math.atan2(eye.y - hero.rig.chest.at.y, larger(0.001, ahead))
		const low = chest - feel.camera.pitch.keeps * this.view.fov
		const high = chest + feel.camera.pitch.keeps * this.view.fov
		const framed = look.locked ? look.down : larger(feel.camera.pitch.up * RAD, smaller(look.down, high))
		const by = smaller(larger(framed, low), look.most) - look.down
		this.after += (by - this.after) * (state.reset ? 1 : share(state.dt, feel.camera.pitch.after))
		const edge = this.view.fov * 0.44
		const minAfter = smaller(chest - edge, look.most) - look.down
		// His head stays in it before his boots do, unless the eye is all but in it, or looks for who he fights.
		const far = (hero.rig.head.at.x - eye.x) * Math.sin(look.yaw) + (hero.rig.head.at.z - eye.z) * Math.cos(look.yaw)
		const head = Math.atan2(eye.y - hero.rig.head.at.y, larger(0.001, far))
		const top = lerp(chest, smaller(chest, head), smooth(far, 0.15, 0.5) * (1 - this.shoulder))
		const maxAfter = larger(top + edge, feel.camera.pitch.up * RAD) - look.down
		this.after = smaller(larger(this.after, minAfter), maxAfter)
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
		const most = lerp(feel.camera.height.most, 0.12, larger(this.tight, this.close))
		this.height = level + clamp((gap + slope * dt) * decay, -most, most)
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
		const climb =
			hero.velocity.y === 0
				? hero.velocity.x * hero.ground.rail.x + hero.velocity.z * hero.ground.rail.z
				: hero.velocity.y
		const falls = hero.alt > 0 ? hero.vy * t - 0.5 * feel.camera.falls * t * t : climb * t
		const x = this.room.at.x + hero.velocity.x * t
		const z = this.room.at.z + hero.velocity.z * t
		const floor = this.room.land.ground(x, z) + feel.camera.height.above
		this.next.put(x, larger(floor, this.room.at.y + falls), z)
	}

	// A hillside can force us closer than a wall. Start braking for
	// it at the same speed, before the lens reaches the ground.
	private reach(hero: Framed, dt: number, state: {readonly reset: boolean}) {
		const room = this.whole * this.room.reach(this.delta, this.next, dt)
		// Hard wall, floor or ceiling contact is never overridden by shortest or the soft brake limit.
		const hard = this.room.stop * this.whole
		const coming = this.room.flies || state.reset ? hard : smaller(hard, this.coming(hero, hard))
		this.raise(this.pose.beside, this.pose.pitch)
		if (!state.reset && this.tight > feel.camera.inside.from) {
			const near: typeof feel.camera.inside = feel.camera.inside
			this.clear = 0
			if (coming <= this.arm) {
				this.arm = smaller(hard, larger(coming, this.arm - this.brakes * dt))
			} else {
				// Slowly where he stands, or every gap he turns past would pump it. On his way it follows, and in a fight it makes
				// room for both of them.
				const hurries =
					1 + 3 * larger(this.shoulder, smooth(Math.hypot(hero.velocity.x, hero.velocity.z), 0.5, 3) * 0.6)
				this.arm += smaller(dt * near.out * hurries, (coming - this.arm) * share(dt, near.opens * hurries))
			}
			return
		}
		const reach = smaller(coming, larger(smaller(this.room.shortest, this.shortest), room))
		// What only comes near him is not worth a jolt.
		const limit = dt * feel.camera.clear.near
		if (state.reset) {
			this.clear = 0
			this.arm = reach
		} else if (reach <= this.arm) {
			this.clear = 0
			const brake = smaller(limit, (this.arm - reach) * share(dt, feel.camera.clear.in))
			const contact = larger(0, this.arm - hard)
			this.arm -= larger(brake, contact)
		} else {
			this.clear += dt
			this.arm += smaller(dt * feel.camera.clear.most, (reach - this.arm) * share(dt, this.opens))
		}
	}

	// How long the arm may be now, if it comes in no faster than it may for the wall that he, or a turn of the view, is about
	// to bring before it, or that one step aside would.
	private coming(hero: Framed, hard: number) {
		const inside: typeof feel.camera.inside = feel.camera.inside
		this.brakes = inside.in
		const soon = Array.reduce(inside.looks, hard, (least, t) => {
			this.nearest.sum(this.room.at, hero.velocity, t)
			const fits = this.fitting(this.pose.turning * t, this.pose.tilting * t)
			this.brakes = larger(this.brakes, (this.arm - larger(inside.least, fits)) / t)
			return smaller(least, fits + inside.in * t)
		})
		if (this.roofed < inside.from) return larger(inside.least, soon)
		// While he stands and it leans, he does not step aside, and tilting the view does not tilt it.
		if (this.bend.to !== 0 && Math.hypot(hero.velocity.x, hero.velocity.z) < 0.1) return larger(inside.least, soon)
		const near = Array.reduce(inside.sides, this.whole, (least, by) => {
			this.nearest.put(
				this.room.at.x + Math.cos(this.pose.heading) * by,
				this.room.at.y,
				this.room.at.z - Math.sin(this.pose.heading) * by
			)
			return smaller(least, this.fitting(0, 0) + inside.in * (Math.abs(by) / inside.steps))
		})
		this.nearest.set(this.room.at)
		const beside = Array.reduce(inside.tilts, near, (least, by) =>
			smaller(least, this.fitting(0, by) + inside.in * (Math.abs(by) / inside.swings))
		)
		return larger(inside.least, smaller(soon, beside))
	}

	// Metres of the arm that fit from there, turned by so much.
	private fitting(turn: number, tilt: number) {
		this.raise(this.pose.beside, this.pose.pitch + tilt)
		return this.whole * this.room.ahead(this.nearest, this.boom(this.way, this.pose.heading + turn, this.flank))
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
