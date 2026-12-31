// Where everybody of an encounter is while nobody disturbs them. It follows from the land and the clock alone, so whoever
// draws them from afar has them where the fight will find them.
import {Array, Number, Option, pipe} from 'effect'

import {walkerAt} from './beat.ts'
import type {Encounter} from './encounter.ts'
import {exactAtan2, exactHypot} from './exact.ts'
import {BODY_RADIUS} from './land.ts'
import type {Land, SpawnPoint} from './land.ts'
import {forRange, isFiniteNumber} from './math.ts'
import {Way} from './solid.ts'
import type {Site} from './watershed.ts'

// How steep a place may be to be put there, on a slippery roof less.
export const STEEP = 0.84
export function steep(land: Land, at: {readonly x: number; readonly y: number; readonly z: number}, limit: number) {
	const most = limit * 0.6
	return !(
		exactHypot(
			land.floor(at.x + 0.3, at.z, at.y) - land.floor(at.x - 0.3, at.z, at.y),
			land.floor(at.x, at.z + 0.3, at.y) - land.floor(at.x, at.z - 0.3, at.y)
		) <= most
	)
}

// Open places across the level court of a settlement, clear of its buildings and of each other.
function courtSpots(land: Land, site: Site, fight: Encounter) {
	const walls = Array.filter(land.near(site.x, site.z, 16), solid => solid.y1 > site.y && solid.y0 <= site.y + 2.2)
	const way = new Way()
	function stands(x: number, z: number, clearance: number) {
		const y = land.floor(x, z, site.y)
		return Option.liftPredicate(
			{x, y, yaw: exactAtan2(x - site.x, z - site.z), z},
			() =>
				isFiniteNumber(y) &&
				Math.abs(y - site.y) <= 0.08 &&
				land.water(x, z) <= y &&
				!steep(land, {x, y, z}, STEEP) &&
				!Array.some(
					walls,
					solid =>
						solid.beside(x, z, clearance) &&
						(solid.away(x, z, way).d < clearance || solid.gap(x, Number.increment(y), z, way).d < clearance)
				)
		)
	}
	const spots: SpawnPoint[] = Array.map(Option.toArray(stands(fight.at.x, fight.at.z, BODY_RADIUS)), at => ({
		...at,
		yaw: fight.at.yaw
	}))
	// R2 low-discrepancy sequence across the flat square, relaxing clearances only if a crowded court needs fallback.
	for (const pass of [
		{clearance: 1, gap: 3},
		{clearance: 0.65, gap: 2},
		{clearance: 0.45, gap: 1.4}
	]) {
		forRange(1, 97, nth => {
			if (spots.length >= fight.population.length) return
			const x = site.x + Number.decrement(((site.seed * 13.7 + nth * 0.7548776662466927) % 1) * 2) * 12.6
			const z = site.z + Number.decrement(((site.seed * 29.3 + nth * 0.5698402909980532) % 1) * 2) * 12.6
			if (Array.some(spots, placed => exactHypot(x - placed.x, z - placed.z) < pass.gap)) return
			Option.map(stands(x, z, pass.clearance), at => {
				spots[spots.length] = at
			})
		})
	}
	return spots
}

export function homesOf(land: Land, fight: Encounter, seconds: number): readonly SpawnPoint[] {
	return pipe(
		fight.site,
		Option.filter(() => fight.population.length > 1),
		Option.match({
			onNone: () =>
				Array.map(fight.population, (_name, nth) =>
					pipe(
						walkerAt(fight.beat, nth, seconds),
						Option.map(at => ({...at, y: land.floor(at.x, at.z, Number.increment(at.y)), yaw: fight.at.yaw})),
						Option.getOrElse(() => fight.at)
					)
				),
			onSome: site => courtSpots(land, site, fight)
		})
	)
}
