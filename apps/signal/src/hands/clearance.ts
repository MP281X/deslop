// The spring and the look-ahead can each be clear and still put the
// interpolated lens behind a crest. Test the final shot, in world space.
import {Array} from 'effect'

import {apart, behind, cuts, large} from './room.ts'
import type {Room} from './room.ts'

import type {Fighter} from '#rules/fighter.ts'
import {larger, smaller} from '#rules/math.ts'
import type {Solid} from '#rules/solid.ts'
import {Vec} from '#rules/vector.ts'

const SAMPLES = Array.range(1, 23)
const ANGLES = Array.makeBy(16, n => (Math.ceil(n / 2) * (n % 2 === 0 ? 1 : -1) * Math.PI) / 8)

function blocks(wall: Solid, eye: Vec, chest: Vec, hips: Vec) {
	if (apart(wall, eye) < 0.14) return true
	return (
		(large(wall) ||
			wall.name === 'floor' ||
			wall.name === 'rail' ||
			(wall.name === 'grove' && apart(wall, chest) > 0.18)) &&
		(cuts(wall, chest, eye, 0.08) || cuts(wall, hips, eye, 0.04))
	)
}

export class Clearance {
	private readonly room: Room
	private readonly offset = new Vec()
	private readonly sample = new Vec()

	constructor(room: Room) {
		this.room = room
	}

	private clear(eye: Vec, hero: Fighter) {
		const chest: Vec = hero.rig.chest.at
		const hips: Vec = hero.rig.pelvis.at
		if (eye.distance(this.room.at) > 9.7 || eye.distance(chest) < 1.9 || eye.distance(hips) < 1.7) return false
		if (Array.some(this.room.close, w => blocks(w, eye, chest, hips))) return false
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

	private seek(wanted: Vec, hero: Fighter) {
		const chest: Vec = hero.rig.chest.at
		const trial = new Vec()
		for (const by of [0.35, 0.75, 1.3, 2, 3]) {
			trial.set(wanted)
			trial.y += by
			if (this.clear(trial, hero)) return trial
			trial.between(wanted, chest, by * 0.21)
			if (this.clear(this.above(trial, hero), hero)) return trial
		}
		// Under a deck, try a level sightline before going overhead.
		for (const turn of ANGLES) {
			for (const angle of [
				[3.5, 0.4],
				[2.5, 2],
				[2.2, -0.25],
				[1.2, 3.8]
			] as const) {
				const place = this.above(behind(chest, this.room.yaw + turn, angle[0], angle[1]), hero)
				if (this.clear(place, hero)) return place
			}
		}
		// A jumping body can itself be inside a canopy. Always leave the eye outside.
		for (const turn of ANGLES) {
			const place = this.above(behind(chest, this.room.yaw + turn, 3, 0.4), hero)
			if (!Array.some(this.room.close, w => apart(w, place) < 0.14)) return place
		}
		return this.above(behind(chest, this.room.yaw, 0.5, 4), hero)
	}

	place(eye: Vec, hero: Fighter, dt: number) {
		const wanted = this.above(new Vec().set(eye), hero)
		this.offset.scale(Math.exp(-dt * 9))
		const next = this.above(new Vec().sum(wanted, this.offset), hero)
		const good = this.clear(next, hero) ? next : this.seek(wanted, hero)
		this.offset.difference(good, wanted)
		eye.set(good)
	}
}
