// The spring and the look-ahead can each be clear and still put the
// interpolated lens behind a crest. Test the final shot, in world space.
import {Array} from 'effect'

import {bearing} from './framing.ts'
import {apart, behind, cuts, large, sheet} from './room.ts'
import type {Room} from './room.ts'

import type {Fighter} from '#rules/fighter.ts'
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
const DEPTHS = [0, 4, 3, 2.4, 1.6] as const
const HEIGHTS = [0, 0.4, 2.6, 4.2, 6] as const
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
	private readonly offset = new Vec()
	private readonly goal = new Vec()
	private readonly pace = new Vec()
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

	private clear(eye: Vec, hero: Fighter) {
		const chest: Vec = hero.rig.chest.at
		const hips: Vec = hero.rig.pelvis.at
		if (
			Math.hypot(eye.x - chest.x, eye.z - chest.z) < 1.25 ||
			eye.distance(this.room.at) > 9.7 ||
			eye.distance(chest) < SPACE ||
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

	private above(eye: Vec, hero: Fighter) {
		const y = larger(eye.y, larger(this.room.floor(eye) + 0.22, hero.land.water(eye.x, eye.z) + 0.18))
		return eye.put(eye.x, y, eye.z)
	}

	private seek(wanted: Vec, hero: Fighter, route: {readonly direct: boolean}) {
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
	private roundEdge(old: Vec, hero: Fighter, heading: number) {
		const chest: Vec = hero.rig.chest.at
		for (const turn of ANGLES) {
			const low = this.above(behind(chest, heading + turn, 3.5, 0.4, 0, this.probe), hero)
			const rim = this.rim.put(low.x, old.y, low.z)
			if (this.free(old, rim, hero) && this.free(rim, low, hero) && this.clear(low, hero)) return rim
		}
		return old
	}

	private outside(hero: Fighter) {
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
	private choose(wanted: Vec, hero: Fighter, dt: number, old: Vec) {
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
		if (this.clear(held, hero) && this.free(old, held, hero)) {
			this.goal.set(held)
			return
		}
		this.goal.set(this.clear(old, hero) ? old : this.seek(old, hero, {direct: true}))
		this.offset.difference(this.goal, this.room.at)
		this.hold = 0.18
	}

	private free(from: Vec, to: Vec, hero: Fighter) {
		const chest: Vec = hero.rig.chest.at
		if (to.distance(chest) < smaller(SPACE, from.distance(chest))) return false
		if (this.room.floor(to) + 0.08 > to.y || hero.land.water(to.x, to.z) + 0.08 > to.y) return false
		const reach = from.distance(to) + 0.05
		const margin = larger(0.2, reach)
		for (const wall of this.room.close) {
			if ((sheet(wall) || wall.beside(to.x, to.z, margin)) && this.crosses(wall, from, to, reach)) return false
		}
		return true
	}

	private crosses(wall: Solid, from: Vec, to: Vec, reach: number) {
		const gap = gapAt(wall, to, this.overhead)
		if (gap < 0.08) return gap <= gapAt(wall, from, this.overhead)
		return gap < reach && apart(wall, from) > 0.045 && cuts(wall, from, to, 0.045)
	}

	// Turning past a post: fold the arm on this side, then extend it on the far side.
	private around(old: Vec, wanted: Vec, hero: Fighter) {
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
		if (this.direction === 0) return 0
		const angle = Math.atan2(this.pivot.x - at.x, this.pivot.z - at.z)
		const by = this.direction * bearing(angle - this.room.yaw)
		return larger(0, larger(-by, by * 0.28) - 0.1)
	}

	private slide(from: Vec, to: Vec, hero: Fighter, limit: number) {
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

	// A manual orbit searches up and down the same radius, never the opposite shoulder.
	private orbit(eye: Vec, old: Vec, hero: Fighter) {
		const at = this.pivot.put(hero.place.x, this.room.at.y, hero.place.z)
		const yaw = this.room.yaw
		const far = smaller(7, larger(2.8, Math.hypot(at.x - eye.x, at.z - eye.z)))
		const over = eye.y - at.y
		for (const depth of DEPTHS) {
			const back = depth === 0 ? far : depth
			for (const height of HEIGHTS) {
				const rise = height === 0 ? over : height
				const trial = this.above(behind(at, yaw, back, rise, 0, this.probe), hero)
				if (this.clear(trial, hero) && this.free(old, trial, hero)) {
					this.goal.set(trial)
					return
				}
			}
		}
		// If he runs behind something mid-turn, try to see over it or slide on around it.
		if (!this.refuge(old, hero)) behind(at, yaw, 2.4, larger(2, over), 0, this.goal)
	}
	private refuge(old: Vec, hero: Fighter) {
		if (this.clear(old, hero)) return false
		const place = this.seek(old, hero, {direct: true})
		if (place === old || this.adjustment(place) >= 0.65) return false
		this.goal.set(place)
		return true
	}

	place(
		eye: Vec,
		old: Vec,
		hero: Fighter,
		dt: number,
		state: {readonly fresh: boolean; readonly locked: boolean},
		direction: number
	) {
		if (state.fresh) {
			this.hold = 0
			this.offset.put(0, 0, 0)
			this.pace.put(0, 0, 0)
			this.above(eye, hero)
			if (!this.clear(eye, hero)) eye.set(this.seek(eye, hero, {direct: false}))
			return
		}
		this.direction = direction
		if (direction === 0) {
			this.choose(this.above(eye, hero), hero, dt, old)
		} else {
			this.orbit(eye, old, hero)
			this.hold = 0
		}
		this.advance(eye, old, hero, dt, state)
	}
	private advance(eye: Vec, old: Vec, hero: Fighter, dt: number, state: {readonly locked: boolean}) {
		// Catch up when a fall or moving deck has cut the sightline. Never snap to the far side.
		const covered = !this.clear(old, hero) || this.adjustment(old) > 0.16
		// Do not swing the whole street around a passing enemy to change shoulders.
		const ordinary = state.locked && old.distance(hero.rig.chest.at) < 8 && hero.alt < 0.6 ? 9 : 21
		const top = covered ? 36 : ordinary
		const limit = dt * top
		const route = this.route(old, hero.rig.chest.at)
		const delta = this.delta.difference(route, old)
		const speed = smaller(top, Math.sqrt((covered ? 850 : ordinary * 13) * delta.length()))
		const step = delta.scale(smaller(1, (dt * speed) / larger(delta.length(), 1e-6)))
		const change = this.change.sum(step, this.pace, -dt)
		const next = this.next
			.sum(old, this.pace, dt)
			.add(change, smaller(1, ((covered ? 720 : 240) * dt * dt) / larger(change.length(), 1e-6)))
		eye.set(
			this.adjustment(next) < larger(0.08, this.adjustment(old)) &&
				this.free(old, next, hero) &&
				(this.clear(next, hero) || (covered && this.free(old, route, hero) && this.clear(this.goal, hero)))
				? next
				: this.slide(old, next, hero, limit)
		)
		this.pace.difference(eye, old).scale(1 / dt)
	}
}
