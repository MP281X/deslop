import {
	Array,
	DateTime,
	Duration,
	Context,
	Effect,
	Fiber,
	FiberHandle,
	HashMap,
	HashSet,
	Layer,
	Option,
	RcMap,
	Ref,
	Result,
	Semaphore,
	Stream,
	String,
	Struct,
	SubscriptionRef,
	pipe
} from 'effect'

import {Headers} from 'effect/http'

import {AuthError} from '@deslop/runtime/shared/auth'

import {makeCatalogue} from './catalogue.ts'
import {catalogueNames} from './descriptors.ts'

import {Discovery, canShowTools, failureMessage} from '#connections/contract.ts'
import type {ConnectionAccess, ServerIdentity, ServerTools} from '#connections/contract.ts'
import {connectionFailure, describe} from '#connections/failure.ts'
import {Connections, gatewayUrl} from '#connections/server.ts'

const discoveryHeaders = Context.Reference<Headers.Headers>('gateway/DiscoveryHeaders', {
	defaultValue: () => Headers.empty
})
export class Gateway extends Context.Service<
	Gateway,
	{
		// A connection that was added or re-authorized is refreshed on its own.
		readonly connected: (
			target: ServerIdentity,
			headers: Headers.Headers,
			commit?: (publish: Effect.Effect<void, AuthError>) => Effect.Effect<boolean, AuthError>
		) => Effect.Effect<boolean, AuthError>
		// A tools/list: runs or joins the first discovery, so a fresh process lists its stored connections' tools.
		readonly first: (headers: Headers.Headers) => Effect.Effect<void>
		// Resolve a known name without requiring the caller to list tools first.
		readonly resolve: (
			name: string,
			headers: Headers.Headers,
			authorize: Effect.Effect<boolean>
		) => Effect.Effect<Option.Option<ConnectionAccess>, AuthError>
		// A tools/list answered from the registry: a stale registry is refreshed in the background, and a changed tool set notifies clients.
		readonly refresh: (headers: Headers.Headers) => Effect.Effect<void>
		// A removed connection's tools leave the registry, and clients hear that their list changed.
		readonly removed: Effect.Effect<void, AuthError>
		readonly tools: (target: ServerIdentity, headers: Headers.Headers) => Stream.Stream<ServerTools, AuthError>
	}
>()('@deslop/gateway/gateway/server/Gateway') {
	static readonly layer = Layer.effect(
		Gateway,
		Effect.gen(function* () {
			const url = yield* gatewayUrl
			const connections = yield* Connections
			const refreshes = yield* Semaphore.make(1)
			const scope = yield* Effect.scope
			const catalogue = yield* makeCatalogue
			const lastRead = yield* Ref.make(Option.none<DateTime.Utc>())
			// Connect's confirmed result supersedes reads that started before it, without waiting on their peers.
			const publications = yield* RcMap.make({
				lookup: Effect.fnUntraced(function* (_target: ServerIdentity) {
					return {lock: yield* Semaphore.make(1), revision: yield* Ref.make(0)}
				})
			})
			// A sweep or cold call joins only discovery of the same connection generation.
			const reading = yield* RcMap.make({
				lookup: Effect.fnUntraced(function* (target: ServerIdentity) {
					const publication = yield* RcMap.get(publications, target)
					const revision = yield* Ref.get(publication.revision)
					function ifCurrent<E>(publish: Effect.Effect<void, E>) {
						return publication.lock.withPermit(
							Effect.gen(function* () {
								if ((yield* Ref.get(publication.revision)) === revision) yield* publish
							})
						)
					}
					const server = yield* connections.target(target.id)
					if (server.generation !== target.generation) return
					if (server.status !== 'Connected') return yield* ifCurrent(catalogue.updateVisible(server, HashSet.empty()))
					return yield* pipe(
						Effect.fromResult(yield* Effect.result(catalogue.readCatalogue(server, yield* discoveryHeaders))),
						Effect.flatMap(found => catalogue.publishCatalogue(server, found)),
						Effect.tapError(error =>
							Effect.logWarning(`${server.name} discovery failed: ${failureMessage(describe(error))}`)
						),
						Effect.tapError(error =>
							Effect.ignore(
								connections.report(server.id, server.generation, Discovery.cases.Failed.make({error: describe(error)})),
								{log: 'Warn', message: 'Cannot save the MCP discovery failure'}
							)
						),
						Effect.mapError(connectionFailure(server.name)),
						ifCurrent
					)
				})
			})
			function readServer(server: ServerIdentity, headers: Headers.Headers) {
				return pipe(
					RcMap.get(reading, Struct.pick(server, ['id', 'generation'])),
					Effect.provideService(discoveryHeaders, headers),
					Effect.scoped
				)
			}
			const discovery = yield* FiberHandle.make<void, never>()
			// Without a caller, Deslop servers are skipped: they answer only on someone's behalf.
			const sweep = Effect.fnUntraced(function* (caller: Option.Option<Headers.Headers>) {
				const headers = Option.getOrElse(caller, () => Headers.empty)
				yield* pipe(
					catalogue.prune,
					Effect.andThen(connections.definitions),
					Effect.map(Array.filter(server => Option.isSome(caller) || server.mode !== 'deslop')),
					Effect.flatMap(
						Effect.forEach(
							(server: ServerIdentity) =>
								Effect.ignore(readServer(server, headers), {log: 'Warn', message: 'Cannot discover MCP tools'}),
							{concurrency: 6, discard: true}
						)
					),
					Effect.andThen(catalogue.prune),
					// The servers' storage failing leaves the registry as it was until the next read.
					Effect.catch(cause => Effect.logWarning('The MCP servers could not be read', cause))
				)
			})
			const read = Effect.fnUntraced(function* (headers: Headers.Headers) {
				yield* Effect.ensuring(
					sweep(Option.some(headers)),
					Effect.flatMap(DateTime.now, now => Ref.set(lastRead, Option.some(now)))
				)
			})
			// Upstreams announce no change Gateway can hear, so their tools are read again every five minutes even while nobody lists them.
			yield* pipe(
				refreshes.withPermits(1)(sweep(Option.none())),
				Effect.withSpan('Gateway.discover'),
				Effect.delay(Duration.minutes(5)),
				Effect.forever,
				Effect.forkIn(scope)
			)
			// The caller waits up to 2 seconds; a slow read finishes in the gateway's scope, and its defect never fails the caller.
			const settle = Effect.fnUntraced(function* (fiber: Fiber.Fiber<void>) {
				yield* pipe(
					Fiber.join(fiber),
					Effect.timeoutOption(Duration.seconds(2)),
					Effect.catchCause(cause => Effect.logWarning('Reading the servers’ tools failed', cause))
				)
			})
			const first = Effect.fn('Gateway.first')(function* (headers: Headers.Headers) {
				if (Option.isSome(yield* Ref.get(lastRead))) return
				yield* settle(
					yield* Option.match(yield* FiberHandle.get(discovery), {
						onNone: () => FiberHandle.run(discovery, refreshes.withPermits(1)(read(headers))),
						onSome: Effect.succeed
					})
				)
			})
			const refresh = Effect.fn('Gateway.refresh')(function* (headers: Headers.Headers) {
				const now = yield* DateTime.now
				// An agent lists tools far more often than upstreams change, so a registry younger than 30 seconds answers alone.
				if (
					!Option.exists(yield* Ref.get(lastRead), at =>
						pipe(at, DateTime.distance(now), Duration.isGreaterThanOrEqualTo(Duration.seconds(30)))
					)
				) {
					return
				}
				yield* FiberHandle.run(
					discovery,
					Effect.withSpan(refreshes.withPermits(1)(read(headers)), 'Gateway.discover'),
					{onlyIfMissing: true}
				)
			})
			const resolveOwner = Effect.fnUntraced(function* (
				name: string,
				owner: ServerIdentity,
				headers: Headers.Headers,
				authorize: Effect.Effect<boolean>
			) {
				const current = yield* pipe(
					connections.target(owner.id),
					Effect.asSome,
					Effect.catchIf(
						error => error.error === undefined,
						() => Effect.succeedNone
					)
				)
				return yield* Option.match(current, {
					onNone: () => Effect.succeedNone,
					onSome: Effect.fnUntraced(function* (server) {
						if (
							server.generation === owner.generation &&
							server.status === 'Connected' &&
							HashSet.has(yield* Ref.get(catalogue.visible), name)
						) {
							return current
						}
						if (!(yield* authorize)) return Option.none()
						if (server.status !== 'Connected') {
							return yield* AuthError.make({message: `${server.name} is not connected; connect it on ${url}`})
						}
						// A replacement must publish its own descriptor for this name; never rediscover another prefix owner.
						yield* readServer(server, headers)
						return Option.none()
					})
				})
			})

			const resolveUnknown = Effect.fnUntraced(function* (
				name: string,
				headers: Headers.Headers,
				authorize: Effect.Effect<boolean>
			) {
				// An older id may hold an underscore, so every server whose id could begin the name is read, never just the first.
				const candidates = Array.filter(yield* connections.definitions, server =>
					String.startsWith(name, `${server.id}__`)
				)
				if (!Array.isArrayNonEmpty(candidates)) return
				// Registered calls use MCP's own auth check; discovery needs a verified bearer before starting work.
				if (!(yield* authorize)) return
				// A saved descriptor is not evidence that the server is still authorized.
				const connected = Array.filter(candidates, server => server.status === 'Connected')
				if (!Array.isArrayNonEmpty(connected)) {
					return yield* AuthError.make({
						message: `${Array.headNonEmpty(candidates).name} is not connected; connect it on ${url}`
					})
				}
				yield* Effect.forEach(connected, server => readServer(server, headers), {
					concurrency: 'unbounded',
					discard: true
				})
			})
			return Gateway.of({
				connected: Effect.fn('Gateway.connected')(function* (target, headers, commit) {
					const publication = yield* RcMap.get(publications, Struct.pick(target, ['id', 'generation']))
					const server = yield* connections.target(target.id)
					if (server.generation !== target.generation) return false
					if (server.status !== 'Connected') {
						return yield* AuthError.make({message: `${server.name} is not connected; connect it on ${url}`})
					}
					// A new Connect attempt cannot join a read started under an older grant.
					const readResult = yield* Effect.result(catalogue.readCatalogue(server, headers))
					const publish = Result.match(readResult, {
						onFailure: error =>
							connections.report(server.id, server.generation, Discovery.cases.Failed.make({error: describe(error)})),
						onSuccess: found => catalogue.publishCatalogue(server, found)
					})
					const guarded = pipe(
						Ref.update(publication.revision, count => count + 1),
						Effect.andThen(publish),
						Effect.mapError(connectionFailure(server.name)),
						Semaphore.withPermit(publication.lock)
					)
					if (!(yield* (commit ?? Effect.as(true))(guarded))) {
						return false
					}
					if (Result.isFailure(readResult)) return yield* connectionFailure(server.name)(readResult.failure)
					return true
				}, Effect.scoped),
				first,
				refresh,
				removed: Effect.withSpan(catalogue.prune, 'Gateway.removed'),
				resolve: Effect.fn('Gateway.resolve')(function* (name, headers, authorize) {
					return yield* pipe(
						yield* Ref.get(catalogue.installed),
						HashMap.get(name),
						Option.match({
							onNone: () => Effect.as(resolveUnknown(name, headers, authorize), Option.none()),
							onSome: owner => resolveOwner(name, owner, headers, authorize)
						})
					)
				}),
				tools: (target, headers) =>
					Stream.unwrap(
						Effect.gen(function* () {
							if (Option.isNone(catalogueNames(yield* SubscriptionRef.get(catalogue.catalogues), target))) {
								const server = yield* connections.get(target.id)
								if (server.generation === target.generation && canShowTools(server)) yield* readServer(target, headers)
							}
							return Stream.map(SubscriptionRef.changes(catalogue.catalogues), all => catalogueNames(all, target))
						})
					)
			})
		})
	)
}
