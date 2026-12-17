import {Cause, Context, Effect, Layer, Option, Schema, Stream} from 'effect'

import {AtomRpc} from 'effect/reactivity'
import type {AsyncResult, Atom} from 'effect/reactivity'
import {Command, Route} from 'effect/ui'

import {liveAtom} from '@deslop/runtime/client/live-stream'
import {WriteError, writeOutcome} from '@deslop/runtime/client/protocol'
import {Shell, observeRead} from '@deslop/runtime/client/shell'
import {deviceView} from '@deslop/runtime/client/snapshot'
import {AuthError} from '@deslop/runtime/shared/auth'
import {RpcStream} from '@deslop/runtime/shared/rpc'

import {RpcContracts} from './contracts.ts'

import {CreateItem, Item, ItemsError} from '#items/contract.ts'

export const AppRoute = Route.union({
	Home: Route.make('/', {
		search: {
			item: Schema.OptionFromOptional(Schema.String),
			pane: Schema.OptionFromOptional(Schema.Literals(['items', 'item']))
		}
	}),
	NotFound: Route.make('/*')
})

export type AppRoute = typeof AppRoute.Type

// What the device keeps of the last live list, shown while the read refreshes or the server can't be reached.
class SavedItems extends Schema.Class<SavedItems, {readonly brand: unique symbol}>('template-app/SavedItems')({
	items: Schema.Array(Item)
}) {}

const makeReads = Effect.gen(function* () {
	const shell = yield* Shell
	class Client extends AtomRpc.Service<Client>()('@deslop/template-app/reads/Client', {
		group: RpcContracts.middleware(RpcStream),
		protocol: shell.protocol
	}) {}

	const items = liveAtom(shell, Client, 'items.watch')
	const saved = yield* deviceView(shell, SavedItems, AppRoute, (read, route) =>
		AppRoute.isAnyOf(['Home'])(route)
			? Option.map(read(items), found => SavedItems.make({items: found}))
			: Option.none()
	)
	return {
		// A write waits for the shell's runtime and uses one client snapshot, so a changed or blocked account never sends it.
		create: Effect.fnUntraced(function* (input: CreateItem) {
			yield* writeOutcome(Context.get(yield* shell.writeContext(Client.runtime), Client)('items.create', input))
		}),
		// Cache first: the saved list stands in until the live one answers, and only a live list takes writes.
		items: saved.read(items, copy => Option.some(copy.items))
	}
})

class Reads extends Context.Service<Reads, Effect.Success<typeof makeReads>>()('@deslop/template-app/reads') {
	static readonly layer = Layer.effect(this, makeReads)
}

export class AddItem extends Command.Service<AddItem>()('Items/AddItem', {
	args: {item: CreateItem},
	error: Schema.Union([AuthError, ItemsError, WriteError, Schema.declare(Cause.isNoSuchElementError)])
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const reads = yield* Reads
			return (input: {readonly item: CreateItem}) => reads.create(input.item)
		})
	)
}

// Both hosts mount the same live read and Add command on the shell's protocol.
export const layerReads = Layer.provideMerge(AddItem.layer, Reads.layer)

export function readItems<A extends AsyncResult.AsyncResult<unknown, unknown>, M>(
	pick: (reads: Context.Service.Shape<typeof Reads>) => Atom.Atom<A>,
	read: (value: A) => M
) {
	return Stream.unwrap(Reads.useSync(reads => observeRead(pick(reads), read)))
}

export function isDetail(route: AppRoute) {
	return (
		AppRoute.isAnyOf(['Home'])(route) &&
		Option.isSome(route.search.item) &&
		!Option.contains(route.search.pane, 'items')
	)
}

export function itemOf(route: AppRoute) {
	if (AppRoute.isAnyOf(['Home'])(route)) return route.search.item
	return Option.none<string>()
}
