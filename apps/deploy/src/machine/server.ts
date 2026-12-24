import {Array, Context, Effect, Layer, Option, Ref} from 'effect'

import {Exposures} from '#exposures/server.ts'
import {Snapshot, SourceRead} from '#inventory/contract.ts'
import type {InventoryItem} from '#inventory/contract.ts'
import {Inventory, watchInventory} from '#inventory/server.ts'

export class Machine extends Context.Service<Machine>()('@deslop/deploy/machine/server/Machine', {
	make: Effect.gen(function* () {
		const inventory = yield* Inventory
		const exposures = yield* Exposures
		const saved = yield* Ref.make(Array.empty<InventoryItem>())
		const view = Effect.fnUntraced(function* (snapshot: Snapshot) {
			const owned = yield* Effect.matchEffect(exposures.items, {
				onFailure: Effect.fnUntraced(function* (cause) {
					return {error: Option.some(cause.message), items: yield* Ref.get(saved)}
				}),
				onSuccess: Effect.fnUntraced(function* (items) {
					yield* Ref.set(saved, items)
					return {error: Option.none<string>(), items}
				})
			})
			return Snapshot.make({
				host: snapshot.host,
				items: [...snapshot.items, ...owned.items],
				sources: [...snapshot.sources, SourceRead.make({error: owned.error, name: 'Exposures'})],
				time: snapshot.time
			})
		})
		return {
			expose: exposures.expose,
			hide: exposures.hide,
			// The inventory and owned exposures, refreshed only while watched or read.
			snapshot: inventory.ensureFresh.pipe(Effect.andThen(inventory.snapshot), Effect.flatMap(view)),
			// The same, as it changes.
			watch: yield* watchInventory(view, inventory, exposures.changes)
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
