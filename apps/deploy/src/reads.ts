import {
	Array,
	Cause,
	Context,
	Effect,
	Function,
	Layer,
	Option,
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
import {AppId, InventoryWatch, ItemId} from '#inventory/contract.ts'
import type {InventoryItem, LogLine} from '#inventory/contract.ts'
import {logLines} from '#inventory/shared.ts'
import {DeployError} from '#machine/contract.ts'
import {MachineHistory} from '#metrics/contract.ts'
import {appHistoryFrames, machineHistoryFrames} from '#metrics/shared.ts'

type DeployReadFailure = typeof DeployReadFailure.Type
export const DeployReadFailure = Schema.Union([
	AuthError,
	DeployError,
	RpcClientError.RpcClientError,
	Schema.declare(Cause.isNoSuchElementError)
])

export type Operation = typeof Operation.Type
export const Operation = Schema.TaggedUnion({Expose: {input: ReachInput}, Restart: {id: AppId}})

export const DeployRoute = Route.union({
	Home: Route.make('/', {
		search: {
			app: Schema.OptionFromOptional(ItemId),
			// The service a job was opened from: Back returns to it.
			from: Schema.OptionFromOptional(ItemId),
			pane: Schema.OptionFromOptional(Schema.Literals(['apps', 'process'])),
			range: Schema.OptionFromOptional(TimeFrame)
		}
	}),
	NotFound: Route.make('/*')
})

export type DeployRoute = typeof DeployRoute.Type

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

export function rangeOf(route: DeployRoute): TimeFrame {
	return Option.getOrElse(selectedRange(route), Function.constant('24h' as const))
}

type SavedDeploy = typeof SavedDeploy.Type
const SavedDeploy = Schema.Struct({
	inventory: InventoryWatch,
	machine: Schema.OptionFromOptionalKey(MachineHistory),
	range: TimeFrame
})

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
			Stream.unwrap(Client.useSync(call => call('inventory.logs', {id}))),
			() => ({lines: Array.empty<LogLine>(), revision: -1}),
			(previous, frame) => {
				if (frame.revision !== 0 && frame.revision !== previous.revision + 1) {
					return Effect.fail(DeployError.make({cause: Option.none(), message: 'Log updates were interrupted.'}))
				}
				const next = logLines(previous.lines, frame)
				return Effect.succeed([{lines: next, revision: frame.revision}, [next]] as const)
			}
		)
		return shell.stream(Client.runtime, get => keepValueThroughOutages(get, lines, reconnectOnDrop))
	})
	const metricsAtoms = Atom.family((range: TimeFrame) => {
		const frames = machineHistoryFrames(
			Stream.unwrap(Client.useSync(call => call('metrics.watch', {minutes: TIME_FRAME_DURATIONS[range]})))
		)
		return shell.stream(Client.runtime, get => keepValueThroughOutages(get, frames, reconnectOnDrop))
	})
	const appAtoms = Atom.family((id: AppId) => {
		const frames = appHistoryFrames(Stream.unwrap(Client.useSync(call => call('metrics.app', {id}))))
		return shell.stream(Client.runtime, get => keepValueThroughOutages(get, frames, reconnectOnDrop))
	})
	const operationAtom = Client.runtime.fn((request: Operation) =>
		Effect.flatMap(Client, call =>
			Operation.match(request, {
				Expose: input => Effect.asVoid(writeOutcome(call('exposures.expose', input.input))),
				Restart: input => writeOutcome(call('inventory.restart', {id: input.id}))
			})
		)
	)
	const saved = yield* deviceView(shell, SavedDeploy, DeployRoute, (read, route) => {
		if (!DeployRoute.isAnyOf(['Home'])(route)) return Option.none()
		const range = rangeOf(route)
		const inventory = Option.map(
			read(inventoryAtom),
			Struct.evolve({
				items: Array.map(item => ({...item, failure: Option.none(), processes: Option.none()})),
				sources: Array.map(source => ({error: Option.none(), name: source.name}))
			})
		)
		const machine = Option.map(read(metricsAtoms(range)), history => ({
			...history,
			error: Option.none(),
			samples: Array.takeRight(history.samples, 1),
			stale: true
		}))
		return Option.map(inventory, found => ({inventory: found, machine, range}))
	})
	const signedInAtom = Atom.readable(get =>
		Option.liftPredicate(get(shell.credentials), () => !get(shell.blocked) && AsyncResult.isSuccess(get(shell.account)))
	)
	return {
		account: shell.account,
		app: appAtoms,
		inventory: saved.read(inventoryAtom, copy => Option.some(copy.inventory)),
		logs: logsAtoms,
		metrics: Atom.family((range: TimeFrame) =>
			saved.read(metricsAtoms(range), copy => (copy.range === range ? copy.machine : Option.none()))
		),
		operation: operationAtom,
		registerToken: Effect.fnUntraced(function* (token: ApnsToken, generation: number) {
			const context = yield* AtomRegistry.getResult(registry, Client.runtime)
			if (!Option.contains(registry.get(signedInAtom), generation)) return
			yield* Client.pipe(
				Effect.flatMap(call =>
					call('push.register', {bundle: bundleIds('deploy').release, token: Redacted.make(token)})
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
