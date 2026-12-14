import {
	Array,
	Duration,
	Context,
	Effect,
	Equal,
	HashMap,
	HashSet,
	Layer,
	Metric,
	Option,
	Predicate,
	Ref,
	Schema,
	Semaphore,
	String,
	Struct,
	pipe
} from 'effect'

import {McpSchema, McpServer} from 'effect/ai'
import {Digest} from 'effect/crypto'
import {Base64Url} from 'effect/encoding'
import {Headers, HttpServerRequest} from 'effect/http'

import {Auth} from '@deslop/runtime/server/auth'
import {AuthError, AuthReason, ON_BEHALF_HEADER} from '@deslop/runtime/shared/auth'
import {DURATION_BOUNDARIES, MILLISECONDS, counted} from '@deslop/runtime/shared/metrics'
import {withOutcome} from '@deslop/runtime/shared/spans'

import {RemoteTool, RemoteTools, ToolArguments} from './contract.ts'
import {compact, prunedTools} from './descriptors.ts'
import {MCP_APP_MIME, pageUnder, withAppPage} from './pages.ts'
import type {AppPage} from './pages.ts'

import {callable, Discovery, UpstreamExchangeError} from '#connections/contract.ts'
import type {ConnectionAccess, ServerId, ServerIdentity} from '#connections/contract.ts'
import {connectionFailure} from '#connections/failure.ts'
import {serverIcons} from '#connections/metadata.ts'
import {Connections, gatewayUrl} from '#connections/server.ts'
import {Grants} from '#grants/server.ts'
import {Upstreams} from '#upstreams/server.ts'

// Upstream MCP calls by the server they name, how they ended, and how long they took.
const MCP_CALLS = Metric.counter('gateway.mcp.calls', {description: 'Upstream MCP tool calls by server and outcome'})
const MCP_DURATION = Metric.histogram('gateway.mcp.duration', {
	attributes: MILLISECONDS,
	boundaries: DURATION_BOUNDARIES,
	description: 'Upstream MCP tool call duration in milliseconds'
})

type ToolTarget = Omit<ConnectionAccess, 'status'>
// Every tool on a list checks the same authorized snapshot by owner.
export const listingConnections = Context.Reference<HashMap.HashMap<ServerId, ConnectionAccess>>(
	'gateway/ListingConnections',
	{defaultValue: () => HashMap.empty()}
)

// Resolution and MCP visibility are one admission phase for this request.
export const callingConnection = Context.Reference<Option.Option<ConnectionAccess>>('gateway/CallingConnection', {
	defaultValue: Option.none
})

export const makeCatalogue = Effect.gen(function* () {
	const registry = yield* McpServer.McpServer
	const auth = yield* Auth
	const url = yield* gatewayUrl
	const connections = yield* Connections
	const grants = yield* Grants
	const upstreams = yield* Upstreams
	const digest = yield* Digest.Digest
	// The request a tool or page read answers, whose caller the upstream is reached for.
	const requestHeaders = Effect.serviceOption(HttpServerRequest.HttpServerRequest).pipe(
		Effect.flatMap(Effect.fromOption),
		Effect.map(Struct.get('headers'))
	)
	const namespaced = Effect.fnUntraced(function* (fullName: string) {
		if (
			fullName.length <= 64 &&
			Option.isSome(String.match(fullName, /^[a-zA-Z0-9_-]+$/u)) &&
			!String.includes(fullName, '__encoded_')
		) {
			return fullName
		}
		return `${pipe(fullName, String.replaceAll(/[^a-zA-Z0-9_-]/gu, '_'), String.slice(0, 41))}__encoded_${String.slice(Base64Url.encode(yield* digest.digest(Digest.sha256, new TextEncoder().encode(fullName))), 0, 12)}`
	})
	const visible = yield* Ref.make(HashSet.empty<string>())
	// Each registered name's owner: lists, pruning and calls go by it, never by a name's prefix.
	const installed = yield* Ref.make<HashMap.HashMap<string, ServerIdentity & {fingerprint: string}>>(HashMap.empty())

	const services = yield* Layer.build(
		McpServer.visibility(
			Effect.fnUntraced(function* (options: Parameters<Parameters<typeof McpServer.visibility>[0]>[0]) {
				if (!HashSet.has(yield* Ref.get(visible), options.target)) return false
				const owner = Option.getOrUndefined(HashMap.get(yield* Ref.get(installed), options.target))
				if (Predicate.isUndefined(owner)) return false
				if (options.method === 'tools/list') {
					const found = Option.getOrUndefined(HashMap.get(yield* listingConnections, owner.id))
					return Predicate.isNotUndefined(found) && found.generation === owner.generation && callable(found)
				}
				const admitted = Option.getOrUndefined(yield* callingConnection)
				if (
					Predicate.isNotUndefined(admitted) &&
					admitted.id === owner.id &&
					admitted.generation === owner.generation
				) {
					return callable(admitted)
				}
				return Option.exists(
					yield* connections.target(owner.id).pipe(
						Effect.tapError(error => Effect.logWarning('Tool visibility could not read its connection', error)),
						Effect.option
					),
					found => found.generation === owner.generation && callable(found)
				)
			})
		).layer
	)
	// McpServer has no removal: a removed name keeps a bare descriptor the usability check hides, so its schema and handler are released.
	const remove = Effect.fnUntraced(function* (name: string) {
		yield* Ref.update(installed, HashMap.remove(name))
		yield* Ref.update(visible, HashSet.remove(name))
		if (String.startsWith(name, 'ui://')) {
			return yield* registry.addResource({
				annotations: Context.empty(),
				handle: Effect.fail(McpSchema.InternalError.make({message: 'This page was removed'})),
				resource: McpSchema.Resource.make({name, uri: name}),
				services
			})
		}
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
	// Serialize only the registry changes. Discovery and tool execution stay concurrent.
	const registryWrites = yield* Semaphore.make(1)
	const prune = registryWrites.withPermit(
		Effect.gen(function* () {
			const definitions = yield* connections.definitions
			const names = prunedTools(definitions, yield* Ref.get(installed))
			yield* Effect.forEach(names, remove, {concurrency: 1, discard: true})
			if (Array.isArrayNonEmpty(names)) yield* registry.notifications['notifications/tools/list_changed']({})
		})
	)
	// A server's tools turn visible together, once its whole list is registered.
	const updateVisible = Effect.fnUntraced(function* (server: ServerIdentity, names: HashSet.HashSet<string>) {
		const owned = pipe(
			Array.fromIterable(yield* Ref.get(installed)),
			Array.filter(entry => entry[1].id === server.id),
			Array.map(entry => entry[0])
		)
		const changed = yield* Ref.modify(visible, current => {
			const next = pipe(current, HashSet.difference(HashSet.fromIterable(owned)), HashSet.union(names))
			return [!Equal.equals(current, next), next]
		})
		yield* pipe(
			owned,
			Array.filter(name => !HashSet.has(names, name)),
			Effect.forEach(remove, {concurrency: 1, discard: true})
		)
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
		if (current.generation !== server.generation || !callable(current)) {
			return yield* AuthError.make({
				message: `${server.name} is not connected; connect it on ${url}`,
				reason: AuthReason.cases.Failed.make({})
			})
		}
		return {
			headers: yield* current.mode === 'deslop'
				? Effect.map(auth.user(headers), user => Headers.fromInput({[ON_BEHALF_HEADER]: user.id}))
				: Effect.succeed(Headers.empty),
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
		const renew = sent.pipe(
			Ref.get,
			Effect.flatMap(token => grants.token(server.id, server.generation, token)),
			Effect.asVoid
		)
		return yield* Effect.tapError(
			upstreams.use(
				authorize,
				run,
				Option.liftPredicate(renew, () => server.mode === 'oauth')
			),
			Effect.fnUntraced(function* (error) {
				if (!Schema.is(UpstreamExchangeError)(error) || !error.unauthorized) return
				const token = yield* Ref.get(sent)
				if (Option.isSome(token)) yield* grants.refused(server.id, server.generation, token.value)
			})
		)
	})
	const call = Effect.fnUntraced(
		function* (server: ToolTarget, tool: McpSchema.Tool, input: unknown) {
			yield* Effect.annotateCurrentSpan({'mcp.server': server.id, 'mcp.tool': tool.name})
			const headers = yield* requestHeaders
			const args = yield* Schema.decodeUnknownEffect(ToolArguments)(input ?? {})
			return yield* withOutcome(
				Effect.trackDuration(
					counted(
						MCP_CALLS,
						outcome => ({outcome, server: server.name}),
						withClient(
							server,
							headers,
							Effect.fnUntraced(function* (client) {
								const result = yield* client.callTool(tool, args)
								yield* Effect.ignore(connections.called(server.id, server.generation), {
									log: 'Warn',
									message: 'Accepted MCP call could not be counted'
								})
								yield* Effect.annotateCurrentSpan({'mcp.is_error': result.isError === true})
								return result
							})
						)
					),
					Metric.withAttributes(MCP_DURATION, {server: server.name}),
					Duration.toMillis
				)
			)
		},
		// The agent reads the failure as a tool result; the trace keeps its cause.
		(effect, server) =>
			Effect.catch(effect, error => {
				const reason = connectionFailure(server.name)(error)
				const outcome =
					Schema.is(UpstreamExchangeError)(error) && error.uncertain
						? 'The action may have run. Check its state before retrying.'
						: 'The action did not run.'
				return Effect.as(
					Effect.logWarning(reason.message),
					McpSchema.CallToolResult.make({
						content: [{text: `${reason.message} ${outcome}`, type: 'text'}],
						isError: true
					})
				)
			})
	)
	// The upstream page under its gateway name; the host reads it once per tool result.
	const readPage = Effect.fnUntraced(
		function* (server: ToolTarget, page: AppPage) {
			const read = yield* withClient(server, yield* requestHeaders, client => client.readResource(page.upstream))
			const found = pageUnder(read, page)
			if (Option.isNone(found)) {
				return yield* McpSchema.InternalError.make({message: `${server.name} sent no page at ${page.upstream}`})
			}
			return found.value
		},
		(effect, server) =>
			effect.pipe(
				Effect.tapCause(cause => Effect.logWarning(`${server.name} page read failed`, cause)),
				// oxlint-disable-next-line @deslop/lint/recover-named-failures -- MCP's InternalError has no cause field; data.cause and the span above keep it
				Effect.mapError(error =>
					McpSchema.InternalError.make({
						data: {cause: error},
						message: `${server.name} could not send this page; check it with list_mcp_connections`
					})
				)
			)
	)
	function readCatalogue(server: ConnectionAccess, headers: Headers.Headers) {
		return Effect.timeout(
			withClient(server, headers, client =>
				client.listTools().pipe(
					Effect.flatMap(Schema.decodeUnknownEffect(RemoteTools)),
					Effect.map(tools => ({icons: serverIcons(client.serverInfo), instructions: client.instructions, tools}))
				)
			),
			Duration.seconds(20)
		)
	}

	// Each distinct page the server's tools name, registered once per connection generation under its gateway name.
	const installPages = Effect.fnUntraced(function* (server: ToolTarget, tools: RemoteTools) {
		return yield* Effect.forEach(
			pipe(
				tools,
				Array.flatMap(tool => Option.toArray(withAppPage(server, tool).page)),
				Array.dedupeWith((a, b) => a.gateway === b.gateway)
			),
			Effect.fnUntraced(function* (page) {
				const fingerprint = `${server.generation}:${page.upstream}`
				if (Option.getOrUndefined(HashMap.get(yield* Ref.get(installed), page.gateway))?.fingerprint !== fingerprint) {
					yield* Ref.update(
						installed,
						HashMap.set(page.gateway, {fingerprint, generation: server.generation, id: server.id})
					)
					yield* registry.addResource({
						annotations: Context.empty(),
						handle: readPage(server, page),
						resource: McpSchema.Resource.make({mimeType: MCP_APP_MIME, name: page.gateway, uri: page.gateway}),
						services
					})
				}
				return page.gateway
			}),
			{concurrency: 1}
		)
	})

	return {
		installed,
		prune,
		publishCatalogue: Effect.fnUntraced(function* (
			server: ConnectionAccess,
			found: Effect.Success<ReturnType<typeof readCatalogue>>
		) {
			const latest = yield* connections.target(server.id)
			if (latest.generation !== server.generation || !callable(latest)) {
				return yield* AuthError.make({
					message: `${server.name} changed while its tools were read`,
					reason: AuthReason.cases.Unavailable.make({})
				})
			}
			const reference = Struct.pick(server, ['id', 'generation', 'name', 'mode', 'url'])

			const registered = yield* pipe(
				found.tools,
				Array.dedupeWith((a, b) => a.name === b.name),
				Effect.forEach(
					Effect.fnUntraced(function* (listed) {
						const tool = withAppPage(server, listed).tool
						const name = yield* namespaced(`${server.id}__${tool.name}`)
						const fingerprint = yield* Schema.encodeEffect(Schema.fromJsonString(RemoteTool))(tool)
						const existing = Option.getOrUndefined(HashMap.get(yield* Ref.get(installed), name))
						// A name another server already owns stays with it: registering it again would send that server's calls here.
						if (Predicate.isNotUndefined(existing) && existing.id !== server.id) {
							yield* Effect.logWarning(`${server.name} lists a tool whose name another server owns`, {name})
							return Option.none<{listed: RemoteTool; name: string}>()
						}
						if (existing?.fingerprint !== `${server.generation}:${fingerprint}`) {
							yield* registry.addTool({
								annotations: Context.empty(),
								handle: (input: unknown) => call(reference, compact(listed), input),
								services,
								tool: McpSchema.Tool.make({...compact(tool), name})
							})
							yield* Ref.update(
								installed,
								HashMap.set(name, {
									fingerprint: `${server.generation}:${fingerprint}`,
									generation: server.generation,
									id: server.id
								})
							)
						}
						return Option.some({listed, name})
					}),
					{concurrency: 1}
				),
				Effect.map(Array.getSomes)
			)
			const tools = Array.map(registered, Struct.get('listed'))
			const pages = yield* installPages(reference, tools)
			yield* updateVisible(server, HashSet.fromIterable([...Array.map(registered, Struct.get('name')), ...pages]))
			yield* connections.report(
				server.id,
				server.generation,
				Discovery.cases.Discovered.make({
					icons: found.icons,
					instructions: found.instructions,
					tools: Array.map(tools, Struct.get('name'))
				})
			)
		}, Semaphore.withPermit(registryWrites)),
		readCatalogue,
		visible
	}
})
