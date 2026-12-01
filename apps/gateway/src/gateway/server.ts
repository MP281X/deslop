import {
	Array,
	Boolean,
	DateTime,
	Duration,
	Context,
	Effect,
	Equal,
	Fiber,
	FiberHandle,
	HashMap,
	HashSet,
	Layer,
	Option,
	RcMap,
	Ref,
	Result,
	Schema,
	Semaphore,
	Stream,
	String,
	Struct,
	SubscriptionRef,
	pipe
} from 'effect'

import {McpSchema, McpServer} from 'effect/ai'
import {Digest} from 'effect/crypto'
import {Base64Url} from 'effect/encoding'
import {Headers, HttpServerRequest} from 'effect/http'

import {Auth} from '@deslop/runtime/server/auth'
import {AuthError, ON_BEHALF_HEADER} from '@deslop/runtime/shared/auth'

import {RemoteTool, RemoteTools, ToolArguments} from './contract.ts'
import {catalogueNames, compact, prunedTools} from './descriptors.ts'
import type {Catalogue} from './descriptors.ts'

import {Discovery, canShowTools, failureMessage} from '#connections/contract.ts'
import type {ConnectionAccess, ServerId, ServerIdentity, ServerTools} from '#connections/contract.ts'
import {connectionFailure, describe} from '#connections/failure.ts'
import {serverIcons} from '#connections/metadata.ts'
import {Connections, gatewayUrl} from '#connections/server.ts'
import {Grants} from '#grants/server.ts'
import {Upstreams} from '#upstreams/server.ts'

const discoveryHeaders = Context.Reference<Headers.Headers>('gateway/DiscoveryHeaders', {
	defaultValue: () => Headers.empty
})
// Every tool on a list checks the same authorized snapshot by owner.
export const listingConnections = Context.Reference<HashMap.HashMap<ServerId, ConnectionAccess>>(
	'gateway/ListingConnections',
	{defaultValue: () => HashMap.empty()}
)

// Resolution and MCP visibility are one admission phase for this request.
export const callingConnection = Context.Reference<Option.Option<ConnectionAccess>>('gateway/CallingConnection', {
	defaultValue: Option.none
})

type ToolTarget = Omit<ConnectionAccess, 'status'>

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
			const registry = yield* McpServer.McpServer
			const auth = yield* Auth
			const url = yield* gatewayUrl
			const connections = yield* Connections
			const grants = yield* Grants
			const upstreams = yield* Upstreams
			const digest = yield* Digest.Digest
			const namespaced = Effect.fnUntraced(function* (fullName: string) {
				if (
					fullName.length <= 64 &&
					Option.isSome(String.match(/^[a-zA-Z0-9_-]+$/u)(fullName)) &&
					!String.includes('__encoded_')(fullName)
				) {
					return fullName
				}
				return `${String.slice(0, 41)(String.replaceAll(/[^a-zA-Z0-9_-]/gu, '_')(fullName))}__encoded_${String.slice(0, 12)(Base64Url.encode(yield* digest.digest(Digest.sha256, new TextEncoder().encode(fullName))))}`
			})
			const visible = yield* Ref.make(HashSet.empty<string>())
			const catalogues = yield* SubscriptionRef.make(HashMap.empty<ServerId, Catalogue>())
			// Each registered name's owner: lists, pruning and calls go by it, never by a name's prefix.
			const installed = yield* Ref.make<HashMap.HashMap<string, ServerIdentity & {fingerprint: string}>>(
				HashMap.empty()
			)
			const refreshes = yield* Semaphore.make(1)
			const scope = yield* Effect.scope
			function readTarget(id: ServerId) {
				return pipe(
					connections.target(id),
					Effect.tapError(error => Effect.logWarning('Tool visibility could not read its connection', error)),
					Effect.option
				)
			}
			const services = yield* Layer.build(
				// MCP visibility is an access predicate, not a tool answer: failing to establish authorization denies visibility without replacing any requested tool result.
				McpServer.visibility(options =>
					Effect.gen(function* () {
						if (!HashSet.has(yield* Ref.get(visible), options.target)) return false
						return yield* pipe(
							yield* Ref.get(installed),
							HashMap.get(options.target),
							Option.match({
								onNone: () => Effect.succeed(false),
								onSome: Effect.fnUntraced(function* (entry) {
									const current = yield* Boolean.match(options.method === 'tools/list', {
										onFalse: Effect.fnUntraced(function* () {
											return yield* pipe(
												yield* callingConnection,
												Option.filter(row => row.id === entry.id && row.generation === entry.generation),
												Option.match({onNone: () => readTarget(entry.id), onSome: Effect.succeedSome})
											)
										}),
										onTrue: Effect.fnUntraced(function* () {
											return HashMap.get(yield* listingConnections, entry.id)
										})
									})
									return Option.exists(
										current,
										found => found.generation === entry.generation && found.status === 'Connected'
									)
								})
							})
						)
					})
				).layer
			)
			// McpServer has no removal: a removed name keeps a bare descriptor the usability check hides, so its schema and handler are released.
			const remove = Effect.fnUntraced(function* (name: string) {
				yield* Ref.update(installed, HashMap.remove(name))
				yield* Ref.update(visible, HashSet.remove(name))
				yield* registry.addTool({
					annotations: Context.empty(),
					handle: () =>
						Effect.succeed(
							McpSchema.CallToolResult.make({content: [{text: 'This tool was removed', type: 'text'}], isError: true})
						),
					services,
					tool: McpSchema.Tool.make({inputSchema: {type: 'object'}, name})
				})
			})
			const prune = Effect.gen(function* () {
				const definitions = yield* connections.definitions
				const names = prunedTools(definitions, yield* Ref.get(installed))
				const generations = pipe(
					definitions,
					Array.filter(server => server.status !== 'Not connected'),
					Array.map(server => [server.id, server.generation] as const),
					HashMap.fromIterable
				)
				yield* SubscriptionRef.update(
					catalogues,
					HashMap.filter((catalogue, id) => pipe(generations, HashMap.get(id), Option.contains(catalogue.generation)))
				)
				yield* Effect.forEach(names, remove, {concurrency: 1, discard: true})
				if (Array.isArrayNonEmpty(names)) yield* registry.notifications['notifications/tools/list_changed']({})
			})
			// A server's tools turn visible together, once its whole list is registered.
			const updateVisible = Effect.fnUntraced(function* (server: ServerIdentity, names: HashSet.HashSet<string>) {
				const owned = yield* Ref.get(installed)
				const changed = yield* Ref.modify(visible, current => {
					const next = pipe(
						current,
						HashSet.filter(
							name =>
								!pipe(
									owned,
									HashMap.get(name),
									Option.exists(entry => entry.id === server.id)
								)
						),
						HashSet.union(names)
					)
					return [!Equal.equals(current, next), next]
				})
				for (const entry of yield* Ref.get(installed)) {
					if (entry[1].id === server.id && !HashSet.has(names, entry[0])) yield* remove(entry[0])
				}
				if (changed) yield* registry.notifications['notifications/tools/list_changed']({})
			})
			const resolveUpstream = Effect.fnUntraced(function* (server: ToolTarget, headers: Headers.Headers) {
				if (server.mode === 'oauth') {
					// Grants rechecks this generation under the token lock; the URL belongs to that generation.
					const token = yield* grants.token(server.id, server.generation, Option.none())
					return {
						headers: Headers.fromInput({authorization: `Bearer ${token}`}),
						token: Option.some(token),
						url: server.url
					}
				}
				const current = yield* connections.target(server.id)
				if (current.generation !== server.generation || current.status !== 'Connected') {
					return yield* AuthError.make({message: `${server.name} is not connected; connect it on ${url}`})
				}
				return {
					headers: yield* Boolean.match(current.mode === 'deslop', {
						onFalse: () => Effect.succeed(Headers.empty),
						onTrue: () => Effect.map(auth.user(headers), user => Headers.fromInput({[ON_BEHALF_HEADER]: user.id}))
					}),
					token: Option.none<string>(),
					url: current.url
				}
			})
			const withClient = Effect.fnUntraced(function* <A>(
				server: ToolTarget,
				headers: Headers.Headers,
				run: Parameters<typeof upstreams.use<A>>[1]
			) {
				// The token the rejected attempt sent, so a refresh replaces exactly that one.
				const sent = yield* Ref.make(Option.none<string>())
				const authorize = Effect.tap(resolveUpstream(server, headers), current => Ref.set(sent, current.token))
				const renew = Effect.asVoid(
					Effect.flatMap(Ref.get(sent), token => grants.token(server.id, server.generation, token))
				)
				return yield* Effect.mapError(
					upstreams.use(
						authorize,
						run,
						Option.liftPredicate(renew, () => server.mode === 'oauth')
					),
					connectionFailure(server.name)
				)
			})
			const call = Effect.fn('Gateway.call')(
				function* (server: ToolTarget, tool: McpSchema.Tool, input: unknown) {
					yield* Effect.annotateCurrentSpan({'mcp.server': server.id, 'mcp.tool': tool.name})
					const request = yield* Effect.flatMap(
						Effect.serviceOption(HttpServerRequest.HttpServerRequest),
						Effect.fromOption
					)
					const args = yield* Schema.decodeUnknownEffect(ToolArguments)(input ?? {})
					return yield* withClient(server, request.headers, client =>
						Effect.tap(client.callTool(tool, args), result =>
							pipe(
								connections.called(server.id, server.generation),
								Effect.ignore({log: 'Warn', message: 'Accepted MCP call could not be counted'}),
								Effect.andThen(Effect.annotateCurrentSpan({'mcp.is_error': result.isError === true}))
							)
						)
					)
				},
				// The agent reads the failure as a tool result; the trace keeps its cause.
				(effect, server) =>
					pipe(
						effect,
						Effect.tapCause(cause => Effect.logWarning(`${server.name} call failed`, cause)),
						Effect.catch(cause =>
							Effect.succeed(
								McpSchema.CallToolResult.make({
									content: [
										{
											text: `${connectionFailure(server.name)(cause).message}. The action may already have committed; inspect its current state before retrying. Use list_mcp_connections for connection failures.`,
											type: 'text'
										}
									],
									isError: true
								})
							)
						)
					)
			)
			function readCatalogue(server: ConnectionAccess, headers: Headers.Headers) {
				return Effect.timeout(
					withClient(server, headers, client =>
						pipe(
							client.listTools(),
							Effect.flatMap(Schema.decodeUnknownEffect(RemoteTools)),
							Effect.map(tools => ({icons: serverIcons(client.serverInfo), instructions: client.instructions, tools}))
						)
					),
					Duration.seconds(20)
				)
			}
			const publishCatalogue = Effect.fnUntraced(function* (
				server: ConnectionAccess,
				found: Effect.Success<ReturnType<typeof readCatalogue>>
			) {
				const latest = yield* connections.target(server.id)
				if (latest.generation !== server.generation || latest.status === 'Not connected') {
					return yield* AuthError.make({
						error: 'temporarily_unavailable',
						message: `${server.name} changed while its tools were read`
					})
				}
				const reference = Struct.pick(server, ['id', 'generation', 'name', 'mode', 'url'])
				const names = yield* Effect.forEach(
					found.tools,
					Effect.fnUntraced(function* (tool) {
						const name = yield* namespaced(`${server.id}__${tool.name}`)
						const fingerprint = yield* Schema.encodeEffect(Schema.fromJsonString(RemoteTool))(tool)
						const existing = HashMap.get(yield* Ref.get(installed), name)
						// A name another server already owns stays with it: registering it again would send that server's calls here.
						if (Option.exists(existing, entry => entry.id !== server.id)) {
							yield* Effect.logWarning(`${server.name} lists a tool whose name another server owns`, {name})
							return Option.none<string>()
						}
						if (!Option.exists(existing, entry => entry.fingerprint === `${server.generation}:${fingerprint}`)) {
							yield* Ref.update(
								installed,
								HashMap.set(name, {
									fingerprint: `${server.generation}:${fingerprint}`,
									generation: server.generation,
									id: server.id
								})
							)
							yield* registry.addTool({
								annotations: Context.empty(),
								handle: (input: unknown) => call(reference, compact(tool), input),
								services,
								tool: McpSchema.Tool.make({...compact(tool), name})
							})
						}
						return Option.some(name)
					}),
					{concurrency: 1}
				)
				const published = HashSet.fromIterable(Array.getSomes(names))
				yield* updateVisible(server, published)
				yield* SubscriptionRef.update(
					catalogues,
					HashMap.set<ServerId, Catalogue>(server.id, {
						generation: server.generation,
						names: Array.sort(Array.fromIterable(published), String.Order)
					})
				)
				yield* connections.report(
					server.id,
					server.generation,
					Discovery.cases.Discovered.make({
						icons: found.icons,
						instructions: found.instructions,
						tools: Array.map(found.tools, tool => tool.name)
					})
				)
			})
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
					if (server.status !== 'Connected') return yield* ifCurrent(updateVisible(server, HashSet.empty()))
					return yield* pipe(
						Effect.fromResult(yield* Effect.result(readCatalogue(server, yield* discoveryHeaders))),
						Effect.flatMap(found => publishCatalogue(server, found)),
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
					prune,
					Effect.andThen(connections.definitions),
					Effect.map(Array.filter(server => Option.isSome(caller) || server.mode !== 'deslop')),
					Effect.flatMap(definitions =>
						Effect.forEach(
							definitions,
							server => Effect.ignore(readServer(server, headers), {log: 'Warn', message: 'Cannot discover MCP tools'}),
							{concurrency: 6, discard: true}
						)
					),
					Effect.andThen(prune),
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
							HashSet.has(yield* Ref.get(visible), name)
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
					String.startsWith(`${server.id}__`)(name)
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
					const catalogue = yield* Effect.result(readCatalogue(server, headers))
					const publish = Result.match(catalogue, {
						onFailure: error =>
							connections.report(server.id, server.generation, Discovery.cases.Failed.make({error: describe(error)})),
						onSuccess: found => publishCatalogue(server, found)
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
					if (Result.isFailure(catalogue)) return yield* connectionFailure(server.name)(catalogue.failure)
					return true
				}, Effect.scoped),
				first,
				refresh,
				removed: Effect.withSpan(prune, 'Gateway.removed'),
				resolve: Effect.fn('Gateway.resolve')(function* (name, headers, authorize) {
					return yield* pipe(
						yield* Ref.get(installed),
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
							if (Option.isNone(catalogueNames(yield* SubscriptionRef.get(catalogues), target))) {
								const server = yield* connections.get(target.id)
								if (server.generation === target.generation && canShowTools(server)) yield* readServer(target, headers)
							}
							return Stream.map(SubscriptionRef.changes(catalogues), all => catalogueNames(all, target))
						})
					)
			})
		})
	)
}
