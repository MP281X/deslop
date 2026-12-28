// The spring and the look-ahead can each be clear and still put the
// interpolated lens behind a crest. Test the final shot, in world space.
import {Array} from 'effect'

import {apart, behind, cuts, large} from './room.ts'
import type {Room} from './room.ts'

import type {Fighter} from '#rules/fighter.ts'
import {larger, smaller} from '#rules/math.ts'
import type {Solid} from '#rules/solid.ts'
import {Vec} from '#rules/vector.ts'

// Room for the whole fighter even when the arm has to fold.
const SPACE = 2.65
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
	if (gapAt(wall, eye, overhead) < 0.14) return true
	return (
		(large(wall) ||
			wall.name === 'floor' ||
			wall.name === 'works' ||
			wall.name === 'awning' ||
			wall.name === 'lantern' ||
			wall.name === 'rail' ||
			(wall.name === 'grove' && apart(wall, chest) > 0.18)) &&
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
		if (Array.some(this.room.close, w => blocks(w, eye, chest, hips, this.overhead))) return false
		for (const k of SAMPLES) {
			this.sample.between(hips, eye, k / 24)
			this.sample.y -= smaller(0.52, larger(0, hips.y - hero.place.y - hero.alt - 0.24)) * (1 - k / 24)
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
		const trial = new Vec()
		const bearing = route.direct ? Math.atan2(chest.x - wanted.x, chest.z - wanted.z) : this.room.yaw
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
			for (const angle of [
				[3.5, 0.4],
				[2.5, 2],
				[2.85, -0.25],
				[1.35, 3.8]
			] as const) {
				const place = this.above(behind(chest, bearing + turn, angle[0], angle[1]), hero)
				if (good(place)) return place
			}
		}
		if (route.direct && this.free(wanted, wanted, hero) && wanted.distance(chest) < 7) return wanted
		return this.outside(hero)
	}

	private outside(hero: Fighter) {
		const chest: Vec = hero.rig.chest.at
		// A jumping body can itself be inside a canopy. Always leave the eye outside.
		for (const turn of ANGLES) {
			const place = this.above(behind(chest, this.room.yaw + turn, 3, 0.4), hero)
			if (!Array.some(this.room.close, w => gapAt(w, place, this.overhead) < 0.14)) return place
		}
		return this.above(behind(chest, this.room.yaw, 1.55, 4), hero)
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
		const held = new Vec().sum(this.room.at, this.offset)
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
		return !Array.some(this.room.close, wall => {
			const gap = gapAt(wall, to, this.overhead)
			if (gap < 0.08) return gap <= gapAt(wall, from, this.overhead)
			return gap < reach && apart(wall, from) > 0.045 && cuts(wall, from, to, 0.045)
		})
	}

	// Turning past a post: fold the arm on this side, then extend it on the far side.
	private around(old: Vec, wanted: Vec, hero: Fighter) {
		const trial = new Vec()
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
		const a = new Vec().difference(old, chest)
		const b = new Vec().difference(this.goal, chest)
		const u = Math.hypot(a.x, a.z)
		const v = Math.hypot(b.x, b.z)
		if (u < 0.01 || v < 0.01 || a.x * b.x + a.z * b.z > u * v * 0.68) return this.goal
		const turn = Math.atan2(a.x, a.z) + (a.z * b.x - a.x * b.z < 0 ? -0.72 : 0.72)
		return behind(chest, turn, -larger(SPACE, smaller(u, v)), larger(0.7, (a.y + b.y) * 0.5))
	}

	private slide(from: Vec, to: Vec, hero: Fighter, limit: number) {
		const best = new Vec().set(from)
		const next = new Vec()
		const penalty = this.clear(from, hero) ? 0 : 2
		const score = {
			value: this.free(from, from, hero)
				? from.distance(to) * 0.35 + from.distance(this.goal) + penalty + 0.01
				: Infinity
		}
		for (const dir of SLIDES) {
			next.sum(from, dir, limit)
			if (this.free(from, next, hero)) {
				const cost =
					next.distance(to) * 0.35 +
					next.distance(this.goal) +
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

	place(eye: Vec, old: Vec, hero: Fighter, dt: number, state: {readonly fresh: boolean}) {
		if (state.fresh) {
			this.hold = 0
			this.offset.put(0, 0, 0)
			this.pace.put(0, 0, 0)
			this.above(eye, hero)
			if (!this.clear(eye, hero)) eye.set(this.seek(eye, hero, {direct: false}))
			return
		}
		this.choose(this.above(eye, hero), hero, dt, old)
		// Catch up when a fall or moving deck has cut the sightline. Never snap to the far side.
		const covered = !this.clear(old, hero)
		const top = covered ? 36 : 21
		const limit = dt * top
		const route = this.route(old, hero.rig.chest.at)
		const delta = new Vec().difference(route, old)
		const speed = smaller(top, Math.sqrt((covered ? 850 : 300) * delta.length()))
		const step = delta.scale(smaller(1, (dt * speed) / larger(delta.length(), 1e-6)))
		const change = new Vec().sum(step, this.pace, -dt)
		const next = new Vec()
			.sum(old, this.pace, dt)
			.add(change, smaller(1, ((covered ? 720 : 240) * dt * dt) / larger(change.length(), 1e-6)))
		eye.set(
			this.free(old, next, hero) &&
				(this.clear(next, hero) || (covered && this.free(old, route, hero) && this.clear(this.goal, hero)))
				? next
				: this.slide(old, next, hero, limit)
		)
		this.pace.difference(eye, old).scale(1 / dt)
	}
}
