import {Array, Context, Effect, Layer, Option, Ref} from 'effect'

import {Exposures} from '#exposures/server.ts'
import {Snapshot, SourceRead} from '#inventory/contract.ts'
import type {InventoryItem} from '#inventory/contract.ts'
import {Inventory} from '#inventory/server.ts'

export class Machine extends Context.Service<Machine>()('@deslop/deploy/machine/server/Machine', {
	make: Effect.gen(function* () {
		const inventory = yield* Inventory
		const exposures = yield* Exposures
		const saved = yield* Ref.make(Array.empty<InventoryItem>())
		return {
			// The inventory and owned exposures, the last ones read while they cannot be, or an app whose site is down would look fine.
			snapshot: Effect.gen(function* () {
				const snapshot = yield* inventory.snapshot
				const error = yield* exposures.items.pipe(
					Effect.flatMap(items => Ref.set(saved, items)),
					Effect.match({onFailure: cause => Option.some(cause.message), onSuccess: () => Option.none<string>()})
				)
				return Snapshot.make({
					host: snapshot.host,
					items: [...snapshot.items, ...(yield* Ref.get(saved))],
					sources: [...snapshot.sources, SourceRead.make({error, name: 'Exposures'})],
					time: snapshot.time
				})
			})
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
