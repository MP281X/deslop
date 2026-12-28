// The spring and the look-ahead can each be clear and still put the
// interpolated lens behind a crest. Test the final shot, in world space.
import {Array, Option, Predicate} from 'effect'

import {bearing} from './framing.ts'
import {apart, behind, cuts, large, sheet} from './room.ts'
import type {Room} from './room.ts'
import type {Framed} from './subject.ts'

import {larger, smaller} from '#rules/math.ts'
import type {Solid} from '#rules/solid.ts'
import {Vec} from '#rules/vector.ts'

// Room for the whole fighter even when the arm has to fold.
const SPACE = 2.65
const SHOULDERS = [
	[3.5, 0.4],
	[2.5, 2],
	[2.85, -0.25],
	[1.35, 3.8]
] as const
const DEPTHS = [0, 4, 3, 2.4, 1.6, 0.8, 0.25] as const
const HEIGHTS = [0, 0.4, 2.6, 3.6, 5, -0.5] as const
const SAMPLES = Array.range(1, 23)
const ANGLES = Array.makeBy(16, n => (Math.ceil(n / 2) * (n % 2 === 0 ? 1 : -1) * Math.PI) / 8)

const SLIDES = Array.makeBy(36, i => {
	const y = 1 - (i + 0.5) / 18
	const flat = Math.sqrt(1 - y * y)
	return new Vec(flat * Math.cos(i * 2.39996), y, flat * Math.sin(i * 2.39996))
})

// Never enter the shaft of a moving platform. The closing gap can pinch the eye against the ground.
function gapAt(wall: Solid, at: Vec, overhead: Vec) {
	return wall.name === 'lift' && at.y < wall.y0
		? apart(wall, overhead.put(at.x, wall.y0 + 0.12, at.z))
		: apart(wall, at)
}

function blocks(wall: Solid, eye: Vec, chest: Vec, hips: Vec, overhead: Vec) {
	const margin = wall.name === 'works' ? 0.26 : 0.14
	if (gapAt(wall, eye, overhead) < margin) return true
	if (wall.name === 'works') return cuts(wall, chest, eye, 0.22) || cuts(wall, hips, eye, 0.18)
	return (
		(large(wall) ||
			wall.name === 'floor' ||
			wall.name === 'awning' ||
			wall.name === 'lantern' ||
			wall.name === 'rail' ||
			((wall.name === 'grove' || wall.name === 'leaves') && apart(wall, chest) > 0.18)) &&
		(cuts(wall, chest, eye, 0.08) || cuts(wall, hips, eye, 0.04))
	)
}

export class Clearance {
	private readonly room: Room
	private other = Option.none<Framed>()
	private readonly across = new Vec()
	private readonly arm = new Vec()
	private readonly line = new Vec()

	// No point between or too close to either fighter makes a useful
	// vantage point, even when there is a clear path there.
	private apart(eye: Vec, chest: Vec) {
		const enemy = Option.getOrUndefined(this.other)
		if (Predicate.isUndefined(enemy)) return SPACE
		const line = this.line.difference(enemy.rig.chest.at, chest)
		const arm = this.arm.difference(eye, chest)
		const part = smaller(1, larger(0, arm.dot(line) / larger(0.01, line.dot(line))))
		return this.across.sum(arm, line, -part).length()
	}

	private readonly offset = new Vec()
	private readonly goal = new Vec()
	private readonly pace = new Vec()
	private hidden = 0
	private hold = 0
	private readonly sample = new Vec()
	private readonly probe = new Vec()
	private readonly next = new Vec()
	private readonly folded = new Vec()
	private readonly rim = new Vec()
	private readonly delta = new Vec()
	private readonly change = new Vec()
	private readonly candidate = new Vec()
	private readonly best = new Vec()
	private readonly routeAt = new Vec()
	private readonly pivot = new Vec()
	private direction = 0
	private readonly start = new Vec()
	private readonly end = new Vec()
	private readonly overhead = new Vec()

	constructor(room: Room) {
		this.room = room
	}

	private clear(eye: Vec, hero: Framed, separation = 3.8) {
		const chest: Vec = hero.rig.chest.at
		const hips: Vec = hero.rig.pelvis.at
		if (
			this.room.floor(eye) + 0.24 > eye.y ||
			eye.distance(this.room.at) > 9.7 ||
			eye.distance(chest) < SPACE ||
			(Option.isSome(this.other) && this.apart(eye, chest) < separation) ||
			eye.distance(hips) < 2.3
		) {
			return false
		}
		const x0 = smaller(eye.x, smaller(chest.x, hips.x)) - 0.4
		const x1 = larger(eye.x, larger(chest.x, hips.x)) + 0.4
		const z0 = smaller(eye.z, smaller(chest.z, hips.z)) - 0.4
		const z1 = larger(eye.z, larger(chest.z, hips.z)) + 0.4
		for (const wall of this.room.close) {
			if (
				(sheet(wall) || (wall.x0 <= x1 && wall.x1 >= x0 && wall.z0 <= z1 && wall.z1 >= z0)) &&
				blocks(wall, eye, chest, hips, this.overhead)
			) {
				return false
			}
		}
		const drop = smaller(0.52, larger(0, hips.y - hero.place.y - hero.alt - 0.24))
		for (const k of SAMPLES) {
			this.sample.between(hips, eye, k / 24)
			this.sample.y -= drop * (1 - k / 24)
			if (this.room.floor(this.sample) + 0.045 > this.sample.y) return false
		}
		return true
	}

	private above(eye: Vec, hero: Framed) {
		const y = larger(eye.y, larger(this.room.floor(eye) + 0.26, hero.land.water(eye.x, eye.z) + 0.18))
		return eye.put(eye.x, y, eye.z)
	}

	private seek(wanted: Vec, hero: Framed, route: {readonly direct: boolean}) {
		const chest: Vec = hero.rig.chest.at
		const trial = this.probe
		const heading = route.direct ? Math.atan2(chest.x - wanted.x, chest.z - wanted.z) : this.room.yaw
		const good = (p: Vec) => this.clear(p, hero) && (!route.direct || this.free(wanted, p, hero))
		for (const by of [0.35, 0.75, 1.3, 2, 3]) {
			trial.set(wanted)
			trial.y += by
			if (good(trial)) return trial
			trial.between(wanted, chest, by * 0.21)
			if (good(this.above(trial, hero))) return trial
		}
		// Under a deck, try a level sightline before going overhead.
		for (const turn of ANGLES) {
			for (const angle of SHOULDERS) {
				const place = this.above(behind(chest, heading + turn, angle[0], angle[1], 0, this.probe), hero)
				if (good(place)) return place
			}
		}
		if (route.direct && this.free(wanted, wanted, hero) && wanted.distance(chest) < 7) {
			return this.roundEdge(wanted, hero, heading)
		}
		return this.outside(hero)
	}

	// A deck can block every straight route. Find a rim we can reach, then drop below it.
	private roundEdge(old: Vec, hero: Framed, heading: number) {
		const chest: Vec = hero.rig.chest.at
		for (const turn of ANGLES) {
			const low = this.above(behind(chest, heading + turn, 3.5, 0.4, 0, this.probe), hero)
			const rim = this.rim.put(low.x, old.y, low.z)
			if (this.free(old, rim, hero) && this.free(rim, low, hero) && this.clear(low, hero)) return rim
		}
		return old
	}

	private outside(hero: Framed) {
		const chest: Vec = hero.rig.chest.at
		// A jumping body can itself be inside a canopy. Always leave the eye outside.
		for (const turn of ANGLES) {
			const place = this.above(behind(chest, this.room.yaw + turn, 3, 0.4, 0, this.probe), hero)
			if (!Array.some(this.room.close, w => gapAt(w, place, this.overhead) < 0.14)) return place
		}
		return this.above(behind(chest, this.room.yaw, 1.55, 4, 0, this.probe), hero)
	}

	// Keep the chosen shoulder as the body moves. Give it time to leave
	// the corner before trying to extend the arm again.
	private choose(wanted: Vec, hero: Framed, dt: number, old: Vec) {
		this.hold -= dt
		if (this.hold <= 0 && this.clear(wanted, hero)) {
			if (this.free(old, wanted, hero)) {
				this.goal.set(wanted)
				return
			}
			if (wanted.distance(old) > 1.1) {
				this.around(old, wanted, hero)
				return
			}
		}
		const held = this.folded.sum(this.room.at, this.offset)
		if (old.distance(hero.rig.chest.at) < 4.5 && this.higher(wanted, old, hero)) return
		if (this.clear(held, hero) && this.free(old, held, hero)) {
			this.goal.set(held)
			return
		}
		this.goal.set(this.clear(old, hero) ? old : this.seek(old, hero, {direct: true}))
		this.offset.difference(this.goal, this.room.at)
		this.hold = 0.18
	}

	private higher(wanted: Vec, old: Vec, hero: Framed) {
		for (const rise of [2, 3.8, 5.5]) {
			const trial = this.probe.between(wanted, this.room.at, 0.3)
			trial.y = this.room.at.y + rise
			if (this.clear(trial, hero) && this.free(old, trial, hero)) {
				this.goal.set(trial)
				return true
			}
		}
		return false
	}

	private free(from: Vec, to: Vec, hero: Framed) {
		const chest: Vec = hero.rig.chest.at
		if (to.distance(chest) < smaller(SPACE, from.distance(chest))) return false
		if (Option.isSome(this.other) && this.apart(to, chest) < smaller(3.2, this.apart(from, chest))) return false
		if (this.room.floor(to) + 0.24 > to.y || hero.land.water(to.x, to.z) + 0.18 > to.y) return false
		const reach = from.distance(to) + 0.05
		const margin = larger(0.2, reach)
		for (const wall of this.room.close) {
			if ((sheet(wall) || wall.beside(to.x, to.z, margin)) && this.crosses(wall, from, to, reach)) return false
		}
		return true
	}

	private crosses(wall: Solid, from: Vec, to: Vec, reach: number) {
		const gap = gapAt(wall, to, this.overhead)
		if (gap < 0.15) return gap <= gapAt(wall, from, this.overhead)
		return gap < reach && apart(wall, from) > 0.045 && cuts(wall, from, to, 0.045)
	}

	// Turning past a post: fold the arm on this side, then extend it on the far side.
	private around(old: Vec, wanted: Vec, hero: Framed) {
		const trial = this.probe
		for (const part of [0.18, 0.34, 0.49]) {
			trial.between(wanted, this.room.at, part)
			if (this.clear(trial, hero) && this.free(old, trial, hero)) {
				this.goal.set(trial)
				return
			}
		}
		this.goal.set(wanted)
	}

	private route(old: Vec, chest: Vec) {
		const a = this.start.difference(old, chest)
		const b = this.end.difference(this.goal, chest)
		const u = Math.hypot(a.x, a.z)
		const v = Math.hypot(b.x, b.z)
		if (u < 0.01 || v < 0.01 || a.x * b.x + a.z * b.z > u * v * 0.68) return this.goal
		const turn = Math.atan2(a.x, a.z) + (a.z * b.x - a.x * b.z < 0 ? -0.72 : 0.72)
		return behind(chest, turn, -larger(SPACE, smaller(u, v)), larger(0.7, (a.y + b.y) * 0.5), 0, this.routeAt)
	}

	private adjustment(at: Vec) {
		if (Option.isSome(this.other)) return 0
		if (this.direction === 0) {
			const angle = Math.atan2(this.pivot.x - at.x, this.pivot.z - at.z)
			return larger(0, Math.abs(bearing(angle - this.room.yaw)) - 0.32)
		}
		const angle = Math.atan2(this.pivot.x - at.x, this.pivot.z - at.z)
		const by = this.direction * bearing(angle - this.room.yaw)
		return larger(0, larger(-by, by * 0.28) - 0.1)
	}

	private slide(from: Vec, to: Vec, hero: Framed, limit: number) {
		const best = this.best.set(from)
		const next = this.candidate
		const penalty = this.clear(from, hero) ? 0 : 2
		const score = {
			value: this.free(from, from, hero)
				? from.distance(to) * 0.35 + from.distance(this.goal) + penalty + this.adjustment(from) * 6 + 0.01
				: Infinity
		}
		for (const dir of SLIDES) {
			next.sum(from, dir, limit)
			if (this.free(from, next, hero)) {
				const cost =
					next.distance(to) * 0.35 +
					next.distance(this.goal) +
					this.adjustment(next) * 6 +
					(this.clear(next, hero) ? 0 : 2) +
					4 * larger(0, SPACE - next.distance(hero.rig.chest.at))
				if (cost < score.value) {
					score.value = cost
					best.set(next)
				}
			}
		}
		return best
	}

	// A corner shortens the boom in the plane of the requested bearing.
	// Keep raising it along that plane rather than swapping shoulders.
	private orbit(eye: Vec, old: Vec, hero: Framed) {
		const at = this.pivot.put(hero.place.x, this.room.at.y, hero.place.z)
		const yaw = this.room.yaw
		const far = smaller(7, larger(0.2, Math.hypot(at.x - eye.x, at.z - eye.z)))
		const over = eye.y - at.y
		const trial = this.probe
		for (const depth of DEPTHS) {
			const back = depth === 0 ? far : depth
			for (const height of HEIGHTS) {
				const rise = height === 0 ? over : height
				this.above(behind(at, yaw, back, rise, 0, trial), hero)
				if (this.clear(trial, hero) && this.free(old, trial, hero)) {
					this.goal.set(trial)
					return
				}
			}
		}
		// If a deck lies between the old and new shots, route around its edge.
		if (this.clear(old, hero)) behind(at, yaw, 0.6, 3.2, 0, this.goal)
		else this.goal.set(this.seek(old, hero, {direct: true}))
	}

	place(
		eye: Vec,
		old: Vec,
		hero: Framed,
		dt: number,
		lock: Option.Option<Framed>,
		state: {readonly direction: number; readonly fresh: boolean}
	) {
		this.other = lock
		if (state.fresh) {
			this.hidden = 0
			this.hold = 0
			this.offset.put(0, 0, 0)
			this.pace.put(0, 0, 0)
			this.above(eye, hero)
			if (!this.clear(eye, hero)) {
				this.orbit(eye, eye, hero)
				eye.set(this.clear(this.goal, hero) ? this.goal : this.seek(eye, hero, {direct: false}))
			}
			return false
		}
		this.direction = state.direction
		if (Option.isSome(lock)) {
			this.choose(this.above(eye, hero), hero, dt, old)
		} else {
			this.orbit(eye, old, hero)
			this.hold = 0
		}
		this.advance(eye, old, hero, dt, {locked: Option.isSome(lock)})
		// A moving deck can separate the eye from the rider completely. Allow
		// time to pass the rim, then cut to a clear shoulder on his side.
		this.hidden = Array.some(this.room.close, wall => large(wall) && cuts(wall, hero.rig.chest.at, eye, 0))
			? this.hidden + dt
			: 0
		if (this.hidden < 0.35) return false
		const shoulder = this.seek(eye, hero, {direct: false})
		if (!this.clear(shoulder, hero, 0)) return false
		eye.set(shoulder)
		this.pace.put(0, 0, 0)
		this.offset.difference(eye, this.room.at)
		this.hold = 0.25
		this.hidden = 0
		return true
	}
	private advance(eye: Vec, old: Vec, hero: Framed, dt: number, state: {readonly locked: boolean}) {
		// Catch up when a fall or moving deck has cut the sightline.
		const covered = !this.clear(old, hero, 0) || this.adjustment(old) > 0.16
		// Do not swing the whole street around a passing enemy to change shoulders.
		const ordinary = state.locked && old.distance(hero.rig.chest.at) < 8 && hero.alt < 0.6 ? 7 : 21
		const hurry = state.locked ? 16 : 36
		const top = covered ? hurry : ordinary
		const limit = dt * top
		const route = state.locked ? this.route(old, hero.rig.chest.at) : this.goal
		const delta = this.delta.difference(route, old)
		const speed = smaller(top, Math.sqrt((covered ? 850 : ordinary * 13) * delta.length()))
		const step = delta.scale(smaller(1, (dt * speed) / larger(delta.length(), 1e-6)))
		const change = this.change.sum(step, this.pace, -dt)
		const next = this.next
			.sum(old, this.pace, dt)
			.add(change, smaller(1, ((covered ? 720 : 240) * dt * dt) / larger(change.length(), 1e-6)))
		eye.set(
			this.free(old, next, hero) &&
				(this.clear(next, hero, 0) || (covered && this.free(old, route, hero) && this.clear(this.goal, hero, 0)))
				? next
				: this.slide(old, next, hero, limit)
		)
		this.pace.difference(eye, old).scale(1 / dt)
	}
}
