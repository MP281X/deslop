import {Array, MutableRef, Predicate, Option} from 'effect'

import {bake, triangleOrder} from './terrain.ts'
import type {PlotRequest} from './terrain.ts'

import {Country} from '#rules/country.ts'
import {shoreOf} from '#rules/lagoon.ts'

export type Seed = {readonly grid: Int16Array; readonly seed: number}

const land = MutableRef.make(Option.none<Country>())
const indices = triangleOrder()

// oxlint-disable-next-line repository/no-import-side-effects -- Worker entry point.
self.addEventListener('message', (event: MessageEvent<Seed | readonly PlotRequest[]>) => {
	const job: Seed | readonly PlotRequest[] = event.data
	if (Predicate.hasProperty(job, 'grid')) {
		land.current = Option.some(new Country(shoreOf(job.grid), job.seed))
		return
	}
	const country = Option.getOrUndefined(land.current)
	if (Predicate.isUndefined(country)) return
	const batch = Array.map(job, request => bake(country, indices, request))
	postMessage(batch, {
		transfer: Array.flatMap(batch, tile =>
			Predicate.hasProperty(tile, 'props')
				? Array.map(tile.props.packets, packet => packet.words.buffer)
				: [tile.bytes, tile.crowns.buffer, tile.roots.buffer]
		)
	})
})
