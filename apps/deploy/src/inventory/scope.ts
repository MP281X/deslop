import {NodeSocket} from '@effect/platform-node'

import {Array, Effect, Layer, Number, Option, Predicate, Schedule, Stream, Struct, pipe} from 'effect'

import {RpcClient, RpcSerialization} from 'effect/rpc'

import type {ActivityOverview} from '@deslop/runtime/shared/activity'
import {CurrentUser, ON_BEHALF_HEADER} from '@deslop/runtime/shared/auth'
import {RPC_PATH} from '@deslop/runtime/shared/schema'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {FailureCount, ScopeRpcs} from './contract.ts'

export function totals(read: Pick<ActivityOverview, 'apps'>) {
	return Array.getSomes(
		Array.map(read.apps, app => {
			const count = Number.sumAll(Array.map(app.slots, Struct.get('failures')))
			return Option.liftPredicate(FailureCount.make({app: app.name, count}), () => count > 0)
		})
	)
}

// A separate subscription so a stalled or offline Scope cannot hold up the host. A drop clears badges until the next live answer.
export function watchFailures(origin: Option.Option<string>, range: TimeFrame) {
	const host = Option.getOrUndefined(origin)
	if (Predicate.isUndefined(host)) return Stream.succeed(Option.some([]))
	const url = new URL(RPC_PATH, host)
	url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
	return Stream.unwrap(
		Effect.map(CurrentUser, user => {
			const protocol = RpcClient.layerProtocolSocket({pingTimeout: '15 seconds'}).pipe(
				Layer.provide(NodeSocket.layerWebSocket(url.href, {headers: {[ON_BEHALF_HEADER]: user.id}})),
				Layer.provide(RpcSerialization.layerSchemaBinary())
			)
			return pipe(
				RpcClient.make(ScopeRpcs),
				Effect.map(client => client['activity.watch'](range)),
				Stream.unwrap,
				Stream.provide(protocol),
				Stream.map(read => Option.some(totals(read))),
				Stream.catch(error =>
					Stream.fromEffect(
						Effect.as(
							Effect.logWarning('Scope activity unavailable', error._tag),
							Option.none<readonly FailureCount[]>()
						)
					)
				),
				Stream.repeat(Schedule.spaced('15 seconds'))
			)
		})
	)
}
