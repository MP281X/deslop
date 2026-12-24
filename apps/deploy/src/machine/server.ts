import {Context, Effect, Layer, Option} from 'effect'

import {Exposures} from '#exposures/server.ts'
import {Snapshot, SourceRead} from '#inventory/contract.ts'
import {Inventory} from '#inventory/server.ts'

export class Machine extends Context.Service<Machine>()('@deslop/deploy/machine/server/Machine', {
	make: Effect.gen(function* () {
		const inventory = yield* Inventory
		const exposures = yield* Exposures
		return {
			// The inventory and owned exposures.
			snapshot: Effect.gen(function* () {
				const snapshot = yield* inventory.snapshot
				const owned = yield* Effect.match(exposures.items, {
					onFailure: cause => ({error: Option.some(cause.message), items: []}),
					onSuccess: items => ({error: Option.none<string>(), items})
				})
				return Snapshot.make({
					host: snapshot.host,
					items: [...snapshot.items, ...owned.items],
					sources: [...snapshot.sources, SourceRead.make({error: owned.error, name: 'Exposures'})],
					time: snapshot.time
				})
			})
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
