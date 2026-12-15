import {
	Array,
	Cause,
	Context,
	Effect,
	Function,
	Layer,
	Number,
	Option,
	Predicate,
	Record,
	Redacted,
	Schema,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Command, Route} from 'effect/ui'

import {keepValueThroughOutages, liveAtom, reconnectOnDrop} from '@deslop/runtime/client/live-stream'
import {WriteError, writeOutcome} from '@deslop/runtime/client/protocol'
import {Shell} from '@deslop/runtime/client/shell'
import {deviceView} from '@deslop/runtime/client/snapshot'
import type {ApnsToken} from '@deslop/runtime/shared/apns'
import {AuthError} from '@deslop/runtime/shared/auth'
import {bundleIds} from '@deslop/runtime/shared/bundle-id'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import {TimeFrame, TIME_FRAME_DURATIONS} from '@deslop/runtime/shared/time'

import {RpcContracts} from '#contracts'

import {ReachInput} from '#exposures/contract.ts'
import {AppId, AppRequest, InventoryWatch, ItemId, SourceRead} from '#inventory/contract.ts'
import type {InventoryItem, LogLine} from '#inventory/contract.ts'
import {logLines, ownerOf} from '#inventory/shared.ts'
import {DeployError} from '#machine/contract.ts'
import {AppHour, HistoryQuery, MachineHistory} from '#metrics/contract.ts'
import {appHistoryFrames, machineHistoryFrames} from '#metrics/shared.ts'
import {AlertDevice} from '#push/contract.ts'

export type DeployReadFailure = typeof DeployReadFailure.Type
export const DeployReadFailure = Schema.Union([
	AuthError,
	DeployError,
	RpcClientError.RpcClientError,
	Schema.declare(Cause.isNoSuchElementError)
])

export type Operation = typeof Operation.Type
export const Operation = Schema.TaggedUnion({Expose: {input: ReachInput}, Restart: {id: AppId}})

export type DeployRoute = typeof DeployRoute.Type
export const DeployRoute = Route.union({
	Home: Route.make('/', {
		search: {
			app: Schema.OptionFromOptional(ItemId),
			// The service a job was opened from: Back returns to it.
			from: Schema.OptionFromOptional(ItemId),
			// The sidebar page shown: Overview without it.
			page: Schema.OptionFromOptional(Schema.Literal('exposures')),
			pane: Schema.OptionFromOptional(Schema.Literals(['apps', 'process'])),
			range: Schema.OptionFromOptional(TimeFrame)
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

export function selectedRange(route: DeployRoute) {
	if (DeployRoute.isAnyOf(['Home'])(route)) return route.search.range
	return Option.none<TimeFrame>()
}

export const DEFAULT_RANGE = '24h' as const

export function rangeOf(route: DeployRoute): TimeFrame {
	return Option.getOrElse(selectedRange(route), Function.constant(DEFAULT_RANGE))
}

// What the device keeps for the next launch: the list, the chart of the last range read and the newest twenty restarts of the last app opened. No failures, processes, logs or errors that could be stale.
export class SavedDeploy extends Schema.Class<SavedDeploy, {readonly brand: unique symbol}>('deploy/SavedDeploy')({
	app: Schema.OptionFromOptionalKey(Schema.Struct({hour: AppHour, id: AppId})),
	inventory: InventoryWatch,
	machine: Schema.OptionFromOptionalKey(Schema.Struct({history: MachineHistory, range: TimeFrame}))
}) {
	// The live reads of the route; a chart or app the route doesn't read yet stays as the copy before held it.
	static keep(
		watch: InventoryWatch,
		current: {
			readonly app: Option.Option<{readonly hour: AppHour; readonly id: AppId}>
			readonly machine: Option.Option<MachineHistory>
			readonly range: TimeFrame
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
				Option.map(found => ({
					history: MachineHistory.make(
						Struct.assign(found, {
							error: Option.none(),
							// A range's chart holds about sixty points; twice that bounds the copy whatever a series holds.
							samples: Array.takeRight(found.samples, 120),
							stale: true
						})
					),
					range: current.range
				})),
				Option.orElse(() => Option.flatMap(previous, Struct.get('machine')))
			)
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

	// The chart of a range, when it is the one the copy holds.
	static machineOf(copy: SavedDeploy, range: TimeFrame) {
		return pipe(
			copy.machine,
			Option.filter(found => found.range === range),
			Option.map(Struct.get('history'))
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
	const logsAtoms = Atom.family((id: AppId) => {
		const lines = Stream.mapAccumEffect(
			Stream.unwrap(Client.useSync(call => call('inventory.logs', AppRequest.make({id})))),
			() => ({lines: Array.empty<LogLine>(), revision: -1}),
			(previous, frame) => {
				if (frame.revision !== 0 && frame.revision !== Number.increment(previous.revision)) {
					return Effect.fail(DeployError.make({message: 'Log updates were interrupted.'}))
				}
				const next = logLines(previous.lines, frame)
				return Effect.succeed([{lines: next, revision: frame.revision}, [next]] as const)
			}
		)
		return shell.stream(Client.runtime, get => keepValueThroughOutages(get, lines, reconnectOnDrop))
	})
	const metricsAtoms = Atom.family((range: TimeFrame) => {
		const frames = machineHistoryFrames(
			Stream.unwrap(
				Client.useSync(call => call('metrics.watch', HistoryQuery.make({minutes: TIME_FRAME_DURATIONS[range]})))
			)
		)
		return shell.stream(Client.runtime, get => keepValueThroughOutages(get, frames, reconnectOnDrop))
	})
	const appAtoms = Atom.family((id: AppId) => {
		const frames = appHistoryFrames(Stream.unwrap(Client.useSync(call => call('metrics.app', AppRequest.make({id})))))
		return shell.stream(Client.runtime, get => keepValueThroughOutages(get, frames, reconnectOnDrop))
	})
	const operationAtom = Client.runtime.fn((request: Operation) =>
		Effect.flatMap(Client, call =>
			Operation.match(request, {
				Expose: input => Effect.asVoid(writeOutcome(call('exposures.expose', input.input))),
				Restart: input => writeOutcome(call('inventory.restart', AppRequest.make({id: input.id})))
			})
		)
	)
	// Only reads the route watches: an app's hour only while its detail is open.
	const saved = yield* deviceView(shell, SavedDeploy, DeployRoute, (read, route, previous) => {
		if (!DeployRoute.isAnyOf(['Home'])(route)) return Option.none()
		const watch = Option.getOrUndefined(read(inventoryAtom))
		if (Predicate.isUndefined(watch)) return Option.none()
		// The app whose detail the route opens, which alone reads an hour.
		const items = Record.fromIterableBy(watch.items, Struct.get('id'))
		const id = pipe(
			Option.liftPredicate(route, isDetail),
			Option.flatMap(appOf),
			Option.flatMap(item => Record.get(items, item)),
			Option.flatMap(ownerOf),
			Option.getOrUndefined
		)
		const range = rangeOf(route)
		return Option.some(
			SavedDeploy.keep(
				watch,
				{
					app: Predicate.isUndefined(id) ? Option.none() : Option.all({hour: read(appAtoms(id)), id: Option.some(id)}),
					machine: read(metricsAtoms(range)),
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
		inventory: saved.read(inventoryAtom, copy => Option.some(copy.inventory)),
		logs: logsAtoms,
		metrics: Atom.family((range: TimeFrame) =>
			saved.read(metricsAtoms(range), copy => SavedDeploy.machineOf(copy, range))
		),
		operation: operationAtom,
		registerToken: Effect.fnUntraced(function* (token: ApnsToken, generation: number) {
			const context = yield* AtomRegistry.getResult(registry, Client.runtime)
			if (!Option.contains(registry.get(signedInAtom), generation)) return
			yield* Client.pipe(
				Effect.flatMap(call =>
					call('push.register', AlertDevice.make({bundle: bundleIds('deploy').release, token: Redacted.make(token)}))
				),
				Effect.provideContext(context)
			)
		}),
		savedSignOut: () => registry.get(saved.signOut),
		signedInAtom
	}
})

export class DeployReads extends Context.Service<DeployReads, Effect.Success<ReturnType<typeof makeReads>>>()(
	'@deslop/deploy/reads/DeployReads'
) {
	static readonly layer = Layer.effect(this, makeReads())
}

export class Execute extends Command.Service<Execute>()('Deploy/Execute', {
	args: {operation: Operation},
	error: Schema.Union([DeployReadFailure, WriteError]),
	success: Schema.Void
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const reads = yield* DeployReads
			const registry = yield* AtomRegistry.AtomRegistry
			return request =>
				Effect.suspend(() => {
					registry.set(reads.operation, request.operation)
					return AtomRegistry.getResult(registry, reads.operation, {suspendOnWaiting: true})
				})
		})
	)
}

// Deploy's own part of what an app mounts on: its reads, and the operations that run on them.
export const layerDeploy = Layer.provideMerge(Execute.layer, DeployReads.layer)

export function scopePath(item: InventoryItem, range: TimeFrame) {
	if (item.kind !== 'service' || !Option.contains(item.owned, true) || !Option.contains(item.scope, 'user')) {
		return Option.none<string>()
	}
	return pipe(
		item.name,
		// Ownership comes from the collector; the unit carries the exact package name without its scope prefix.
		String.match(/^deslop-(?<source>[a-z0-9-]+)\.service$/u),
		Option.flatMap(match => Option.fromUndefinedOr(match.groups?.['source'])),
		Option.map(source => `/?source=${source}&range=${range}`)
	)
}
