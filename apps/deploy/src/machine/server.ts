import {Array, Context, Effect, HashMap, Layer, Option, Ref} from 'effect'
import type {Stream} from 'effect'

import type {Admin} from '@deslop/runtime/shared/auth'

import type {ExposeInput, ReachInput} from '#exposures/contract.ts'
import {Exposures} from '#exposures/server.ts'
import {Snapshot, SourceRead} from '#inventory/contract.ts'
import type {ExposureName, InventoryItem, InventoryRow, ItemId} from '#inventory/contract.ts'
import {Inventory, watchInventory} from '#inventory/server.ts'
import {listStatus, steadyRows, workloads} from '#inventory/shared.ts'
import type {DeployError} from '#machine/contract.ts'
import type {HistorySnapshot} from '#metrics/shared.ts'

export class Machine extends Context.Service<
	Machine,
	{
		readonly expose: (input: ExposeInput, admin: Admin) => Effect.Effect<string, DeployError>
		readonly hide: (name: ExposureName, admin: Admin) => Effect.Effect<void, DeployError>
		readonly reach: (input: ReachInput, admin: Admin) => Effect.Effect<string, DeployError>
		// The inventory and owned exposures, refreshed only while watched or read.
		readonly snapshot: Effect.Effect<Snapshot>
		// The rows the list shows, by id, with what it says beside them.
		readonly watch: Stream.Stream<HistorySnapshot<ItemId, InventoryRow, ReturnType<typeof listStatus>>>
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
					items: [...snapshot.items, ...owned.items],
					processesAt: snapshot.processesAt,
					sources: [...snapshot.sources, SourceRead.make({error: owned.error, name: 'Exposures'})],
					time: snapshot.time
				})
			})
			const held = yield* Ref.make(HashMap.empty<ItemId, InventoryRow>())
			const list = Effect.fnUntraced(function* (snapshot: Snapshot) {
				const current = yield* view(snapshot)
				const rows = yield* Ref.updateAndGet(held, before => steadyRows(workloads(current.items), before))
				return {rows, status: listStatus(current)}
			})
			return Machine.of({
				expose: exposures.expose,
				hide: exposures.hide,
				reach: exposures.reach,
				snapshot: inventory.ensureFresh.pipe(Effect.andThen(inventory.snapshot), Effect.flatMap(view)),
				watch: yield* watchInventory(list, inventory, exposures.changes)
			})
		})
	)
}
