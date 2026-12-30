import {Array, Cause, Effect, Layer, MutableRef, Option, Predicate, Stream, pipe} from 'effect'

import {bake, triangleOrder} from './terrain.ts'
import type {PlotRequest} from './terrain.ts'

import {Country} from '#rules/country.ts'
import {shoreOf} from '#rules/lagoon.ts'

export type Seed = {readonly grid: Int16Array; readonly seed: number}

const land = MutableRef.make(Option.none<Country>())
const indices = triangleOrder()

function work(job: Seed | readonly PlotRequest[]) {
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
}

// oxlint-disable-next-line repository/no-import-side-effects -- Worker entry point.
pipe(
	Layer.effectDiscard(
		Stream.fromEventListener<MessageEvent<Seed | readonly PlotRequest[]>>(self, 'message').pipe(
			Stream.runForEach(event =>
				Effect.sync(() => {
					work(event.data)
				})
			),
			// The landscape hears an error, and the renderer begins anew.
			Effect.tapCause(cause => Effect.sync(() => reportError(Cause.squash(cause))))
		)
	),
	Layer.launch,
	Effect.runFork
)
