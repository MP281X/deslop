// One candidate per picture. Only touch pages that play already surveyed:
// a flock must never make the walker wait for new terrain.
import {Array, Number, Option, Predicate} from 'effect'

import type {Focus} from './environment.ts'

import type {Standing} from '#hands/subject.ts'
import type {Land} from '#rules/land.ts'
import {scatter} from '#rules/survey.ts'

const PITCH = 14
const CLEAR = new Float32Array(72)
const OFFSETS = Array.cartesian([-1, 0, 1], [-1, 0, 1])
type Roost = {
	away: number
	readonly i: number
	readonly j: number
	since: number
	readonly x: number
	readonly y: number
	readonly z: number
}

function search(land: Land, i: number, j: number) {
	const x = i * PITCH + scatter(i, j, 17) * 4
	const z = j * PITCH + scatter(i, j, 23) * 4
	const country = Option.getOrUndefined(land.country)
	if (Predicate.isUndefined(country) || !country.surveyed(x, z)) return Option.none<Roost>()
	const y = land.ground(x, z)
	if (
		y < land.water(x, z) ||
		Math.abs(y - land.ground(x + 0.7, z)) > 0.18 ||
		Math.abs(y - land.ground(x - 0.7, z)) > 0.18 ||
		Array.isReadonlyArrayNonEmpty(land.near(x, z, 1.3))
	) {
		return Option.none<Roost>()
	}
	return Option.some({away: 0, i, j, since: Infinity, x, y, z})
}

function startle(bird: Roost, standing: readonly Standing[], time: number) {
	for (const one of standing) {
		const dx = bird.x - one.body.place.x
		const dz = bird.z - one.body.place.z
		if (dx * dx + dz * dz < (one.body.fast > 0 ? 96 : 32) && Math.abs(bird.y - one.body.place.y) < 3) {
			const perch = bird
			perch.away = Math.atan2(dx, dz)
			perch.since = time
			return
		}
	}
}

export class Rooks {
	private next = 0
	private perches: readonly Roost[] = []
	private i = Infinity
	private j = Infinity
	step(out: Float32Array, focus: Focus, standing: readonly Standing[], time: number) {
		out.set(CLEAR)
		const land = standing[0]?.body.land
		if (Predicate.isUndefined(land)) return
		const i = Number.round(focus.x / PITCH, 0)
		const j = Number.round(focus.z / PITCH, 0)
		if (i !== this.i || j !== this.j) {
			this.i = i
			this.j = j
			this.next = 0
			this.perches = Array.filter(this.perches, p => Math.abs(p.i - i) <= 1 && Math.abs(p.j - j) <= 1)
		}
		this.look(land)
		Array.forEach(this.perches, (bird, n) => {
			if (time - bird.since > 4.5) return
			if (bird.since === Infinity) startle(bird, standing, time)
			out.set([bird.x, bird.y, bird.z, 1, bird.away, Number.max(0, time - bird.since), 0, 0], n * 8)
		})
	}
	private look(land: Land) {
		const offset = OFFSETS[this.next]
		if (Predicate.isUndefined(offset)) return
		this.next = Number.increment(this.next)
		const i = this.i + offset[0]
		const j = this.j + offset[1]
		if (Array.some(this.perches, p => p.i === i && p.j === j)) return
		Option.map(search(land, i, j), bird => {
			this.perches = Array.append(this.perches, bird)
		})
	}
}
