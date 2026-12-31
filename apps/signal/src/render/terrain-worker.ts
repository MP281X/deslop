import {Array, Deferred, Effect, Predicate} from 'effect'

import type {Extent} from './bounds.ts'
import {bake, triangleOrder} from './terrain.ts'
import type {Baked, PlotRequest} from './terrain.ts'

import {Country} from '#rules/country.ts'
import {shoreOf} from '#rules/lagoon.ts'
import {serve} from '#stretch/workers.ts'
import type {Work} from '#stretch/workers.ts'

export type Seed = {readonly bounds: readonly Extent[]; readonly grid: Int16Array; readonly seed: number}
// The land first, then its tiles.
export type TerrainWork = Work<Seed | readonly PlotRequest[], readonly Baked[]>

const land = Deferred.makeUnsafe<{readonly bounds: readonly Extent[]; readonly country: Country}>()
const indices = triangleOrder()

function buffersOf(tile: Baked) {
	return Predicate.hasProperty(tile, 'props')
		? Array.map(tile.props.packets, packet => packet.words.buffer)
		: [tile.bytes, tile.crowns.buffer, tile.roots.buffer]
}

// oxlint-disable-next-line repository/no-import-side-effects -- A worker is an entry of its own: loading it starts it.
serve<TerrainWork>((job, answer) => {
	if (Predicate.hasProperty(job, 'grid')) {
		return Deferred.succeed(land, {bounds: job.bounds, country: new Country(shoreOf(job.grid), job.seed)})
	}
	return Effect.map(Deferred.await(land), world => {
		const batch = Array.map(job, request => bake(world.country, indices, request, world.bounds))
		answer(batch, Array.flatMap(batch, buffersOf))
	})
})
