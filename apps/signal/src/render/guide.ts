// The way to the next shrine: which sites stand around him, and the wind that leads on to the nearest one still dark.
import {Array, Number, Option, Predicate} from 'effect'

import type {Journey} from './engine.ts'

import type {Country} from '#rules/country.ts'
import {forRange, larger, smaller} from '#rules/math.ts'
import {SETTLEMENTS} from '#rules/settlements.ts'
import type {Site} from '#rules/watershed.ts'

const NOWHERE = {key: -1, x: 0, y: 0, z: 0}

export type Visit = (site: Site, d: number, options: {readonly lit: boolean}) => void

class Nearest {
	d = Infinity
	site = Option.none<Site>()
	clear() {
		this.d = Infinity
		this.site = Option.none()
	}
	offer(site: Site, d: number) {
		if (d >= this.d) return
		this.d = d
		this.site = Option.some(site)
	}
}

export class Guide {
	visible = false
	private readonly country: Country
	private key = -1
	private cleared = false
	private since = 0
	private readonly dark = new Nearest()
	private readonly shrine = new Nearest()

	constructor(country: Country) {
		this.country = country
	}

	step(journey: Journey, eye: {readonly x: number; readonly z: number}, visit: Visit) {
		const [x, y, z] = journey.state.hero ?? [eye.x, 0, eye.z]
		const seals = journey.state.seals ?? []
		this.dark.clear()
		this.shrine.clear()
		const survey = (site: Site) => {
			const lit = Option.isNone(SETTLEMENTS[site.kind].trial) || Array.contains(seals, site.key)
			const d = Math.hypot(site.x - x, site.z - z)
			if (!lit) this.dark.offer(site, d)
			if (Option.isSome(SETTLEMENTS[site.kind].trial) && d < 80) this.shrine.offer(site, d)
			if (d < 480) visit(site, d, {lit})
		}
		this.country.nearby(x, z, 520, survey)
		// Once the whole valley is restored, keep drawing the way over
		// the next ridge. Don't submit the local masonry a second time.
		if (Option.isNone(this.dark.site)) {
			this.country.nearby(x, z, 1040, site => {
				if (Math.hypot(site.x - x, site.z - z) > 520) survey(site)
			})
		}
		this.burn(journey, seals)
		this.lead(journey, {x, y, z})
	}

	// The fire that runs out over the ground from a shrine just restored.
	private burn(journey: Journey, seals: readonly number[]) {
		const site = Option.getOrElse(this.shrine.site, () => NOWHERE)
		const key: number = site.key
		const cleared = Array.contains(seals, key)
		if (key !== this.key) this.since = -100
		else if (cleared && !this.cleared) this.since = journey.time
		this.key = key
		this.cleared = cleared
		const radius = cleared ? (journey.time - this.since) * 12 : -1
		journey.frame.flameY.set([site.y + 1.46])
		journey.frame.shrine.set([site.x, site.z, radius, key < 0 ? 0 : 1])
	}

	private lead(journey: Journey, hero: {readonly x: number; readonly y: number; readonly z: number}) {
		const site = Option.getOrUndefined(this.dark.site)
		const d = this.dark.d
		this.visible = d > 9 && larger(Math.abs(hero.x), Math.abs(hero.z)) > 29
		if (Predicate.isUndefined(site) || !this.visible) return
		const dx = (site.x - hero.x) / d
		const dz = (site.z - hero.z) / d
		journey.frame.guide.set([dx, dz, smaller(17, d), journey.state.calm === true ? 0 : 1])
		forRange(0, 4, k => {
			const s = Number.increment(k) * 4.25
			journey.frame.windBed.set([this.country.map.read(hero.x + dx * s, hero.z + dz * s, 'bed') - hero.y], k)
		})
	}
}
