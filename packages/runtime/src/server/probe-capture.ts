import {Array, Context, Effect, Layer, Option, Record, Ref, Schema} from 'effect'

import type {Toolkit} from 'effect/ai'
import {HttpRouter} from 'effect/http'
import type {Rpc, RpcGroup} from 'effect/rpc'

export type ProbeRpc = {readonly contract: Rpc.AnyWithProps; readonly name: string}

export type Route = {readonly method: string; readonly path: string}
export type ProbeTool = {
	readonly name: string
	readonly parametersSchema: Schema.Top
	readonly successSchema: Schema.Top
}

// Only the probe command provides this service; normal servers neither collect inventories nor accept fixture identities.
export class AuthorizationProbe extends Context.Service<
	AuthorizationProbe,
	{
		readonly directory: string
		readonly routes: Ref.Ref<readonly Route[]>
		readonly rpcs: Ref.Ref<readonly ProbeRpc[]>
		readonly tools: Ref.Ref<readonly ProbeTool[]>
	}
>()('@deslop/runtime/server/probe-capture/AuthorizationProbe') {}

export const layerProbeRouter = Layer.effect(
	HttpRouter.HttpRouter,
	Effect.gen(function* () {
		const router = yield* HttpRouter.HttpRouter
		const probe = Option.getOrUndefined(yield* Effect.serviceOption(AuthorizationProbe))
		if (probe === undefined) return router
		const captured = probe.routes
		function capture(current: HttpRouter.HttpRouter, prefix: string): HttpRouter.HttpRouter {
			return HttpRouter.HttpRouter.of({
				...current,
				add: Effect.fnUntraced(function* (method, path, handler, options) {
					yield* Ref.update(captured, routes => Array.append(routes, {method, path: `${prefix}${path}`}))
					return yield* current.add(method, path, handler, options)
				}),
				addAll: Effect.fnUntraced(function* (routes) {
					yield* Ref.update(
						captured,
						Array.appendAll(Array.map(routes, route => ({method: route.method, path: `${prefix}${route.path}`})))
					)
					return yield* current.addAll(routes)
				}),
				prefixed: path => capture(current.prefixed(path), `${prefix}${path}`)
			})
		}
		return capture(router, '')
	})
)

export const recordRpcContracts = Effect.fn('Probe.recordRpcContracts')(function* <Rpcs extends Rpc.AnyWithProps>(
	group: RpcGroup.RpcGroup<Rpcs>
) {
	yield* Option.match(yield* Effect.serviceOption(AuthorizationProbe), {
		onNone: () => Effect.void,
		onSome: active =>
			Ref.update(active.rpcs, saved =>
				Array.appendAll(
					saved,
					Array.map(Array.fromIterable(group.requests), entry => ({contract: entry[1], name: entry[0]}))
				)
			)
	})
})

export const recordToolContracts = Effect.fn('Probe.recordToolContracts')(function* (contracts: Toolkit.Any) {
	const active = Option.getOrUndefined(yield* Effect.serviceOption(AuthorizationProbe))
	if (active === undefined) return
	const tools = yield* Effect.forEach(
		Record.values(contracts.tools),
		tool =>
			Effect.gen(function* () {
				return {
					name: yield* Schema.decodeUnknownEffect(Schema.String)(tool.name),
					parametersSchema: tool.parametersSchema,
					successSchema: tool.successSchema
				}
			}),
		{concurrency: 1}
	)
	yield* Ref.update(active.tools, Array.appendAll(tools))
})
