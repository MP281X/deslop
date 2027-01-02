import {Array, Deferred, Effect, Option, Predicate} from 'effect'

import type {Extent} from './bounds.ts'
import {bake, triangleOrder} from './terrain.ts'
import type {Baked, PlotRequest} from './terrain.ts'
import {TileCache} from './tile-cache.ts'

import {Country} from '#rules/country.ts'
import {shoreOf} from '#rules/lagoon.ts'
import type {Plans} from '#rules/watershed.ts'
import {serve} from '#stretch/workers.ts'
import type {Work} from '#stretch/workers.ts'

export type Seed = {
	readonly bounds: readonly Extent[]
	readonly grid: Int16Array
	readonly plans: Plans
	readonly seed: number
	readonly version: string
}
// The land first, then its tiles.
export type TerrainWork = Work<Seed | readonly PlotRequest[], readonly Baked[]>

const land = Deferred.makeUnsafe<{
	readonly bounds: readonly Extent[]
	readonly cache: TileCache
	readonly country: Country
}>()
const indices = triangleOrder()

function buffersOf(tile: Baked) {
	return Predicate.hasProperty(tile, 'props')
		? Array.map(tile.props.packets, packet => packet.words.buffer)
		: [tile.bytes]
}

// oxlint-disable-next-line repository/no-import-side-effects -- A worker is an entry of its own: loading it starts it.
serve<TerrainWork>((job, answer) => {
	if (Predicate.hasProperty(job, 'grid')) {
		const country = new Country(shoreOf(job.grid), job.seed)
		country.map.plans = job.plans
		return Deferred.succeed(land, {bounds: job.bounds, cache: new TileCache(job.version, job.seed), country})
	}
	return Effect.gen(function* () {
		const world = yield* Deferred.await(land)
		const cached = yield* world.cache.read(job)
		const fresh = Array.empty<{readonly baked: Baked; readonly job: PlotRequest}>()
		const batch = Array.map(job, (request, i) => {
			const hit = Option.getOrUndefined(cached[i] ?? Option.none())
			if (Predicate.isNotUndefined(hit)) return hit
			const baked = bake(world.country, indices, request, world.bounds)
			fresh[fresh.length] = {baked, job: request}
			return baked
		})
		world.cache.write(fresh)
		answer(batch, Array.flatMap(batch, buffersOf))
	})
})
