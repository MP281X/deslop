import {Array, Cause, Context, Effect, Layer, Option, Schema, Stream, String, Struct, pipe} from 'effect'

import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Route} from 'effect/ui'

import {Range} from '@deslop/components/range'
import {keepValueThroughOutages, liveAtom, reconnectOnDrop} from '@deslop/runtime/client/live-stream'
import {Shell} from '@deslop/runtime/client/shell'
import {deviceView} from '@deslop/runtime/client/snapshot'
import {AuthError} from '@deslop/runtime/shared/auth'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import {TIME_FRAME_DURATIONS} from '@deslop/runtime/shared/time'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {RpcContracts} from '#contracts'

import {InventoryRow, InventoryWatch, ItemId, SourceRead} from '#inventory/contract.ts'
import type {InventoryItem} from '#inventory/contract.ts'
import {inventoryFrames} from '#inventory/shared.ts'
import {DeployError} from '#machine/contract.ts'
import {HistoryQuery, MachineHistory} from '#metrics/contract.ts'
import {machineHistoryFrames} from '#metrics/shared.ts'

export type DeployReadFailure = typeof DeployReadFailure.Type
export const DeployReadFailure = Schema.Union([
	AuthError,
	DeployError,
	RpcClientError.RpcClientError,
	Schema.declare(Cause.isNoSuchElementError)
])

export type DeployRoute = typeof DeployRoute.Type
export const DeployRoute = Route.union({
	Home: Route.make('/', {
		search: {
			app: Schema.OptionFromOptional(ItemId),
			// The span every chart and figure reads; none is the last hour.
			range: Schema.OptionFromOptional(Range)
		}
	}),
	NotFound: Route.make('/*')
})

export function appOf(route: DeployRoute) {
	if (DeployRoute.isAnyOf(['Home'])(route)) return route.search.app
	return Option.none<ItemId>()
}

// The span the screen reads unless the range switch picks another: the last hour.
export const RANGE = '1h' satisfies TimeFrame

// The span the route reads.
export function rangeOf(route: DeployRoute): Range {
	return DeployRoute.isAnyOf(['Home'])(route) ? Option.getOrElse(route.search.range, () => RANGE) : RANGE
}

// What the device keeps for the next launch: the list and the hour's chart. No failures, programs or errors that could be stale.
export class SavedDeploy extends Schema.Class<SavedDeploy, {readonly brand: unique symbol}>('deploy/SavedDeploy')({
	inventory: InventoryWatch,
	machine: Schema.OptionFromOptionalKey(MachineHistory),
	// The span the machine's chart was read over.
	range: Range
}) {
	// The live reads of the route; a chart the route doesn't read yet stays as the copy before held it.
	static keep(
		watch: InventoryWatch,
		current: {readonly machine: Option.Option<MachineHistory>; readonly range: Range},
		previous: Option.Option<SavedDeploy>
	) {
		return SavedDeploy.make({
			inventory: InventoryWatch.make(
				Struct.assign(watch, {
					rows: Array.map(watch.rows, row =>
						InventoryRow.make(Struct.assign(row, {item: {...row.item, failure: Option.none()}, programs: []}))
					),
					sources: Array.map(watch.sources, source => SourceRead.make({error: Option.none(), name: source.name}))
				})
			),
			machine: pipe(
				current.machine,
				Option.map(found =>
					MachineHistory.make(
						Struct.assign(found, {
							error: Option.none(),
							// The hour's chart holds about sixty points; twice that bounds the copy whatever a series holds.
							points: Array.takeRight(found.points, 120),
							stale: true
						})
					)
				),
				Option.orElse(() =>
					pipe(
						previous,
						Option.filter(copy => copy.range === current.range),
						Option.flatMap(Struct.get('machine'))
					)
				)
			),
			range: current.range
		})
	}
}

const makeReads = Effect.fnUntraced(function* () {
	const shell = yield* Shell
	const registry = yield* AtomRegistry.AtomRegistry
	class Client extends AtomRpc.Service<Client>()('Deploy/Rpc', {
		group: RpcContracts.middleware(RpcStream),
		protocol: shell.protocol
	}) {}

	const inventoryAtom = shell.stream(Client.runtime, get =>
		keepValueThroughOutages(
			get,
			inventoryFrames(Stream.unwrap(Client.useSync(call => call('inventory.watch', undefined)))),
			reconnectOnDrop
		)
	)
	const startsAtom = liveAtom(shell, Client, 'metrics.starts')
	const historyAtoms = Atom.family((range: Range) => {
		const frames = machineHistoryFrames(
			Stream.unwrap(
				Client.useSync(call => call('metrics.watch', HistoryQuery.make({minutes: TIME_FRAME_DURATIONS[range]})))
			)
		)
		return shell.stream(Client.runtime, get => keepValueThroughOutages(get, frames, reconnectOnDrop))
	})
	const saved = yield* deviceView(shell, SavedDeploy, DeployRoute, (read, route, previous) => {
		if (!DeployRoute.isAnyOf(['Home'])(route)) return Option.none()
		const range = rangeOf(route)
		return Option.map(read(inventoryAtom), watch =>
			SavedDeploy.keep(watch, {machine: read(historyAtoms(range)), range}, previous)
		)
	})
	const signedInAtom = Atom.readable(get =>
		Option.liftPredicate(get(shell.credentials), () => !get(shell.blocked) && AsyncResult.isSuccess(get(shell.account)))
	)
	return {
		account: shell.account,
		failures: Atom.family((range: Range) => liveAtom(shell, Client, 'inventory.failures', range)),
		inventory: saved.read(inventoryAtom, copy => Option.some(copy.inventory)),
		// The machine's history over a span, the saved copy's while it is of the same span.
		metrics: Atom.family((range: Range) =>
			saved.read(historyAtoms(range), copy => (copy.range === range ? copy.machine : Option.none()))
		),
		savedSignOut: () => registry.get(saved.signOut),
		signedInAtom,
		starts: startsAtom
	}
})

export class DeployReads extends Context.Service<DeployReads, Effect.Success<ReturnType<typeof makeReads>>>()(
	'@deslop/deploy/reads/DeployReads'
) {
	static readonly layer = Layer.effect(this, makeReads())
}

// Deploy's own part of what an app mounts on: its reads.
export const layerDeploy = DeployReads.layer

export function scopeApp(item: InventoryItem) {
	if (item.kind !== 'service' || !Option.contains(item.owned, true) || !Option.contains(item.scope, 'user')) {
		return Option.none<string>()
	}
	return pipe(
		item.name,
		// Ownership comes from the collector; the unit carries the exact package name without its scope prefix.
		String.match(/^deslop-(?<source>[a-z0-9-]+)\.service$/u),
		Option.flatMap(match => Option.fromUndefinedOr(match.groups?.['source']))
	)
}
