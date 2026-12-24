import {Array, Context, Effect, Layer, Option, Ref} from 'effect'
import type {Stream} from 'effect'

import type {ExposeInput} from '#exposures/contract.ts'
import {Exposures} from '#exposures/server.ts'
import {Snapshot, SourceRead} from '#inventory/contract.ts'
import type {ExposureName, InventoryItem} from '#inventory/contract.ts'
import {Inventory, watchInventory} from '#inventory/server.ts'
import type {DeployError} from '#machine/contract.ts'

export class Machine extends Context.Service<
	Machine,
	{
		readonly expose: (input: ExposeInput) => Effect.Effect<string, DeployError>
		readonly hide: (name: ExposureName) => Effect.Effect<void, DeployError>
		// The inventory and owned exposures, refreshed only while watched or read.
		readonly snapshot: Effect.Effect<Snapshot>
		// The same, as it changes.
		readonly watch: Stream.Stream<Snapshot>
	}
>()('@deslop/deploy/machine/server/Machine') {
	static readonly layer = Layer.effect(
		this,
		Effect.gen(function* () {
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
			return Machine.of({
				expose: exposures.expose,
				hide: exposures.hide,
				snapshot: inventory.ensureFresh.pipe(Effect.andThen(inventory.snapshot), Effect.flatMap(view)),
				watch: yield* watchInventory(view, inventory, exposures.changes)
			})
		})
	)
}
