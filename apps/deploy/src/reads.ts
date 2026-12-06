import {Array, Cause, Context, Effect, Layer, Option, Redacted, Schema, Stream, String, pipe} from 'effect'

import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Command, Route} from 'effect/ui'

import {keepValueThroughOutages, liveAtom, reconnectOnDrop} from '@deslop/runtime/client/live-stream'
import {WriteError, writeOutcome} from '@deslop/runtime/client/protocol'
import {Shell} from '@deslop/runtime/client/shell'
import {deviceView} from '@deslop/runtime/client/snapshot'
import type {ApnsToken} from '@deslop/runtime/shared/apns'
import {AuthError} from '@deslop/runtime/shared/auth'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import {TimeFrame, timeFrameDuration} from '@deslop/runtime/shared/time'

import {RpcContracts} from '#contracts'

import {ReachInput} from '#exposures/contract.ts'
import {AppId, ItemId, RunRequest, Snapshot} from '#inventory/contract.ts'
import type {InventoryItem} from '#inventory/contract.ts'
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
export const Operation = Schema.TaggedUnion({
	Expose: {input: ReachInput},
	Restart: {id: AppId},
	Run: {request: RunRequest},
	Stop: {id: AppId}
})

export const DeployRoute = Route.union({
	Home: Route.make('/', {
		search: {
			app: Schema.optional(ItemId),
			// The service a job was opened from: Back returns to it.
			from: Schema.optional(ItemId),
			pane: Schema.optional(Schema.Literals(['apps', 'process'])),
			// One executable of the service, whose own history the detail shows.
			process: Schema.optional(Schema.String),
			range: Schema.optional(TimeFrame)
		}
	}),
	NotFound: Route.make('/*')
})

export type DeployRoute = typeof DeployRoute.Type

export function isDetail(route: DeployRoute) {
	return DeployRoute.isAnyOf(['Home'])(route) && route.search.app !== undefined && route.search.pane !== 'apps'
}

export function appOf(route: DeployRoute) {
	if (DeployRoute.isAnyOf(['Home'])(route)) return route.search.app
	return undefined
}

export function selectedRange(route: DeployRoute) {
	if (DeployRoute.isAnyOf(['Home'])(route)) return route.search.range
	return undefined
}

export function rangeOf(route: DeployRoute): TimeFrame {
	return selectedRange(route) ?? '24h'
}

type SavedDeploy = typeof SavedDeploy.Type
const SavedDeploy = Schema.Struct({inventory: Snapshot, machine: Schema.optionalKey(MachineHistory), range: TimeFrame})

const makeReads = Effect.fnUntraced(function* () {
	const shell = yield* Shell
	const registry = yield* AtomRegistry.AtomRegistry
	class Client extends AtomRpc.Service<Client>()('Deploy/Rpc', {
		group: RpcContracts.middleware(RpcStream),
		protocol: shell.protocol
	}) {}

	const inventoryAtom = liveAtom(Client, 'inventory.watch')
	const logsAtoms = Atom.family((id: AppId) => liveAtom(Client, 'inventory.logs', {id}))
	const metricsAtoms = Atom.family((range: TimeFrame) => {
		const frames = machineHistoryFrames(
			Stream.unwrap(Client.useSync(call => call('metrics.watch', {minutes: timeFrameDuration(range)})))
		)
		return Client.runtime.atom(get => keepValueThroughOutages(get, frames, reconnectOnDrop))
	})
	const appAtoms = Atom.family((id: AppId) => {
		const frames = appHistoryFrames(Stream.unwrap(Client.useSync(call => call('metrics.app', {id}))))
		return Client.runtime.atom(get => keepValueThroughOutages(get, frames, reconnectOnDrop))
	})
	const operationAtom = Client.runtime.fn((request: Operation) =>
		Effect.flatMap(Client, call =>
			Operation.match(request, {
				Expose: input => Effect.asVoid(writeOutcome(call('exposures.expose', input.input))),
				Restart: input => writeOutcome(call('inventory.restart', {id: input.id})),
				Run: input => writeOutcome(call('inventory.run', input.request)),
				Stop: input => writeOutcome(call('inventory.stop', {id: input.id}))
			})
		)
	)
	const saved = yield* deviceView(shell, SavedDeploy, DeployRoute, (read, route) => {
		if (!DeployRoute.isAnyOf(['Home'])(route)) return undefined
		const range = rangeOf(route)
		const inventory = read(inventoryAtom)
		const machine = read(metricsAtoms(range))
		if (inventory === undefined) return undefined
		return {
			inventory: {
				...inventory,
				items: Array.map(inventory.items, item => ({...item, failure: Option.none(), processes: Option.none()})),
				sources: Array.map(inventory.sources, source => ({error: Option.none(), name: source.name}))
			},
			...(machine !== undefined && {
				machine: {...machine, error: Option.none(), samples: Array.takeRight(machine.samples, 1), stale: true}
			}),
			range
		}
	})
	const signedInAtom = Atom.readable(get =>
		Option.liftPredicate(get(shell.credentials), () => !get(shell.blocked) && AsyncResult.isSuccess(get(shell.account)))
	)
	return {
		account: shell.account,
		app: appAtoms,
		inventory: saved.read(inventoryAtom, copy => copy.inventory),
		logs: logsAtoms,
		metrics: Atom.family((range: TimeFrame) =>
			saved.read(metricsAtoms(range), copy => {
				if (copy.range !== range) return undefined
				return copy.machine
			})
		),
		operation: operationAtom,
		registerToken: Effect.fnUntraced(function* (token: ApnsToken, generation: number) {
			const context = yield* AtomRegistry.getResult(registry, Client.runtime)
			if (!Option.contains(registry.get(signedInAtom), generation)) return
			yield* pipe(
				Client,
				Effect.flatMap(call => call('push.register', {bundle: 'xyz.mp281x.deploy', token: Redacted.make(token)})),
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
		String.match(/^deslop-([a-z0-9-]+)\.service$/u),
		Option.flatMap(match => Array.get(match, 1)),
		Option.map(source => `/?source=${source}&range=${range}`)
	)
}
