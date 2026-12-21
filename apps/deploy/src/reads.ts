import {
	Array,
	Cause,
	Context,
	Duration,
	Effect,
	Layer,
	Option,
	Predicate,
	Record,
	Schema,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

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

import {AppId, AppRequest, InventoryWatch, ItemId, SourceRead} from '#inventory/contract.ts'
import type {InventoryItem} from '#inventory/contract.ts'
import {historyApp} from '#inventory/shared.ts'
import {DeployError} from '#machine/contract.ts'
import {AppHour, HistoryQuery, MachineHistory} from '#metrics/contract.ts'
import {appHistoryFrames, machineHistoryFrames, processDaysFrames} from '#metrics/shared.ts'

export type DeployReadFailure = typeof DeployReadFailure.Type
export const DeployReadFailure = Schema.Union([
	AuthError,
	DeployError,
	RpcClientError.RpcClientError,
	Schema.declare(Cause.isNoSuchElementError)
])

export type Page = typeof Page.Type
export const Page = Schema.Literals(['machine', 'apps', 'jobs', 'exposures'])

export type DeployRoute = typeof DeployRoute.Type
export const DeployRoute = Route.union({
	Home: Route.make('/', {
		search: {
			app: Schema.OptionFromOptional(ItemId),
			// The service a job was opened from: Back returns to it.
			from: Schema.OptionFromOptional(ItemId),
			// The default page is the machine's, the home the app's mark opens.
			page: Schema.OptionFromOptional(Page),
			pane: Schema.OptionFromOptional(Schema.Literals(['apps', 'process'])),
			// The span every chart and figure reads; none is the last hour.
			range: Schema.OptionFromOptional(Range)
		}
	}),
	NotFound: Route.make('/*')
})

export function isDetail(route: DeployRoute) {
	return (
		DeployRoute.isAnyOf(['Home'])(route) &&
		Option.isSome(route.search.app) &&
		!Option.contains(route.search.pane, 'apps')
	)
}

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
export const TEN_DAYS = Duration.days(10)

// What the device keeps for the next launch: the list, the hour's chart and the newest twenty restarts of the last app opened. No failures, processes, starts or errors that could be stale.
export class SavedDeploy extends Schema.Class<SavedDeploy, {readonly brand: unique symbol}>('deploy/SavedDeploy')({
	app: Schema.OptionFromOptionalKey(Schema.Struct({hour: AppHour, id: AppId})),
	inventory: InventoryWatch,
	machine: Schema.OptionFromOptionalKey(MachineHistory),
	// The span the machine's chart was read over.
	range: Range
}) {
	// The live reads of the route; a chart or app the route doesn't read yet stays as the copy before held it.
	static keep(
		watch: InventoryWatch,
		current: {
			readonly app: Option.Option<{readonly hour: AppHour; readonly id: AppId}>
			readonly machine: Option.Option<MachineHistory>
			readonly range: Range
		},
		previous: Option.Option<SavedDeploy>
	) {
		return SavedDeploy.make({
			app: pipe(
				current.app,
				Option.map(found => ({
					hour: AppHour.make({
						processError: Option.none(),
						processes: [],
						restartError: Option.none(),
						restartPending: false,
						restarts: Array.takeRight(found.hour.restarts, 20),
						time: found.hour.time
					}),
					id: found.id
				})),
				Option.orElse(() => Option.flatMap(previous, Struct.get('app')))
			),
			inventory: InventoryWatch.make(
				Struct.assign(watch, {
					items: Array.map(watch.items, item => ({...item, failure: Option.none(), processes: Option.none()})),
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
							samples: Array.takeRight(found.samples, 120),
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

	// The hour of an app, when it is the one the copy holds.
	static appOf(copy: SavedDeploy, id: AppId) {
		return pipe(
			copy.app,
			Option.filter(found => found.id === id),
			Option.map(Struct.get('hour'))
		)
	}
}

const makeReads = Effect.fnUntraced(function* () {
	const shell = yield* Shell
	const registry = yield* AtomRegistry.AtomRegistry
	class Client extends AtomRpc.Service<Client>()('Deploy/Rpc', {
		group: RpcContracts.middleware(RpcStream),
		protocol: shell.protocol
	}) {}

	const inventoryAtom = liveAtom(shell, Client, 'inventory.watch')
	const startsAtom = liveAtom(shell, Client, 'metrics.starts')
	function historyAtom(minutes: Duration.Duration) {
		const frames = machineHistoryFrames(
			Stream.unwrap(Client.useSync(call => call('metrics.watch', HistoryQuery.make({minutes}))))
		)
		return shell.stream(Client.runtime, get => keepValueThroughOutages(get, frames, reconnectOnDrop))
	}
	const historyAtoms = Atom.family((range: Range) => historyAtom(TIME_FRAME_DURATIONS[range]))
	const appAtoms = Atom.family((id: AppId) => {
		const frames = appHistoryFrames(Stream.unwrap(Client.useSync(call => call('metrics.app', AppRequest.make({id})))))
		return shell.stream(Client.runtime, get => keepValueThroughOutages(get, frames, reconnectOnDrop))
	})
	// The saved copy only needs the selected app's restarts. Process histories stay in memory.
	const saved = yield* deviceView(shell, SavedDeploy, DeployRoute, (read, route, previous) => {
		if (!DeployRoute.isAnyOf(['Home'])(route)) return Option.none()
		const range = rangeOf(route)
		const watch = Option.getOrUndefined(read(inventoryAtom))
		if (Predicate.isUndefined(watch)) return Option.none()
		// The app whose detail the route opens.
		const items = Record.fromIterableBy(watch.items, Struct.get('id'))
		const id = pipe(
			Option.liftPredicate(route, isDetail),
			Option.flatMap(appOf),
			Option.flatMap(item => Record.get(items, item)),
			Option.flatMap(historyApp),
			Option.getOrUndefined
		)
		return Option.some(
			SavedDeploy.keep(
				watch,
				{
					app: Predicate.isUndefined(id) ? Option.none() : Option.all({hour: read(appAtoms(id)), id: Option.some(id)}),
					machine: read(historyAtoms(range)),
					range
				},
				previous
			)
		)
	})
	const signedInAtom = Atom.readable(get =>
		Option.liftPredicate(get(shell.credentials), () => !get(shell.blocked) && AsyncResult.isSuccess(get(shell.account)))
	)
	return {
		account: shell.account,
		app: Atom.family((id: AppId) => saved.read(appAtoms(id), copy => SavedDeploy.appOf(copy, id))),
		// Ten days only while a detail shows them; nothing keeps a copy.
		context: historyAtom(TEN_DAYS),
		inventory: saved.read(inventoryAtom, copy => Option.some(copy.inventory)),
		// The machine's history over a span, the saved copy's while it is of the same span.
		metrics: Atom.family((range: Range) =>
			saved.read(historyAtoms(range), copy => (copy.range === range ? copy.machine : Option.none()))
		),
		processDays: Atom.family((id: AppId) => {
			const frames = processDaysFrames(
				Stream.unwrap(Client.useSync(call => call('metrics.processDays', AppRequest.make({id}))))
			)
			return shell.stream(Client.runtime, get => keepValueThroughOutages(get, frames, reconnectOnDrop))
		}),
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

export function scopePath(item: InventoryItem) {
	if (item.kind !== 'service' || !Option.contains(item.owned, true) || !Option.contains(item.scope, 'user')) {
		return Option.none<string>()
	}
	return pipe(
		item.name,
		// Ownership comes from the collector; the unit carries the exact package name without its scope prefix.
		String.match(/^deslop-(?<source>[a-z0-9-]+)\.service$/u),
		Option.flatMap(match => Option.fromUndefinedOr(match.groups?.['source'])),
		Option.map(source => `/?source=${source}`)
	)
}
