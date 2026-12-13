import {NodeCrypto} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	Context,
	DateTime,
	Deferred,
	Effect,
	Fiber,
	Function,
	HashMap,
	Layer,
	Number,
	Option,
	Ref,
	Schema,
	Struct,
	Tuple,
	pipe
} from 'effect'

// oxlint-disable-next-line @deslop/lint/test-boundaries -- Gateway registers tools in this in-memory registry. The test reads ownership without opening a transport.
import {McpSchema, McpServer} from 'effect/ai'
import {Headers} from 'effect/http'

import {Auth} from '@deslop/runtime/server/auth'
import {Origins} from '@deslop/runtime/server/origins'
import {AuthError, AuthReason, UserId} from '@deslop/runtime/shared/auth'

import {Gateway} from './server.ts'

import {ConnectionGeneration, Discovery, ServerId, ServerUrl} from '#connections/contract.ts'
import type {ConnectionState} from '#connections/contract.ts'
import {Connections} from '#connections/server.ts'
import {Grants} from '#grants/server.ts'
import {Upstreams} from '#upstreams/server.ts'
import type {Upstream} from '#upstreams/server.ts'

const headers = Headers.empty

function connection(id: string, generation: string) {
	return {
		addedAt: DateTime.makeUnsafe(0),
		error: Option.none(),
		generation: ConnectionGeneration.make(generation),
		icons: [],
		id: ServerId.make(id),
		instructions: Option.some('Not needed to call'),
		issuer: Option.none(),
		mode: 'public',
		name: id,
		names: [],
		scope: Option.none(),
		status: 'Connected',
		tools: 1,
		url: Schema.decodeSync(ServerUrl)(`https://${id}.example.test/mcp`)
	} satisfies ConnectionState
}

function descriptor(name: string, type = 'string') {
	return McpSchema.Tool.make({inputSchema: {properties: {value: {type}}, type: 'object'}, name})
}

function peer(tools: Effect.Effect<readonly McpSchema.Tool[]>) {
	return {
		callTool: () => Effect.die('Discovery must not call a tool'),
		expired: Function.constFalse,
		instructions: Option.none(),
		listTools: () => tools,
		readResource: () => Effect.die('Discovery must not read a page'),
		serverInfo: Option.none()
	} satisfies Upstream
}

const setup = Effect.fnUntraced(function* (
	initial: readonly ConnectionState[],
	upstream: (url: string) => Effect.Effect<Upstream>
) {
	const rows = yield* Ref.make(HashMap.fromIterable(Array.map(initial, row => Tuple.make(row.id, row))))
	const scans = yield* Ref.make(0)
	const targets = yield* Ref.make<readonly ServerId[]>([])
	const reports = yield* Ref.make<readonly Discovery[]>([])
	const reads = yield* Ref.make<readonly string[]>([])
	const storage = Layer.mock(Connections, {
		definitions: Ref.update(scans, Number.increment).pipe(
			Effect.andThen(Ref.get(rows)),
			Effect.map(found => Array.fromIterable(HashMap.values(found)))
		),
		get: Effect.fnUntraced(function* (id) {
			return yield* pipe(
				HashMap.get(yield* Ref.get(rows), id),
				Effect.fromOption,
				Effect.mapError(() =>
					AuthError.make({cause: Option.none(), message: 'Removed', reason: AuthReason.cases.Failed.make({})})
				)
			)
		}),
		report: (_, __, outcome) => Ref.update(reports, Array.append(outcome)),
		target: Effect.fnUntraced(function* (id) {
			yield* Ref.update(targets, Array.append(id))
			return yield* pipe(
				yield* Ref.get(rows),
				HashMap.get(id),
				Option.match({
					onNone: () =>
						Effect.fail(
							AuthError.make({cause: Option.none(), message: 'Removed', reason: AuthReason.cases.Failed.make({})})
						),
					onSome: row => Effect.succeed(Struct.pick(row, ['id', 'generation', 'mode', 'status', 'url', 'name']))
				})
			)
		})
	})
	const clients = Layer.effect(
		Upstreams,
		Upstreams.makeSessions(
			Effect.fnUntraced(function* (url) {
				yield* Ref.update(reads, Array.append(url))
				return yield* upstream(url)
			})
		)
	)
	const context = yield* Layer.build(
		Gateway.layer.pipe(
			Layer.provideMerge(McpServer.McpServer.layer),
			Layer.provide(
				Layer.mergeAll(
					clients,
					storage,
					Layer.mock(Auth, {user: () => Effect.succeed({admin: true, id: UserId.make('github:1'), name: 'owner'})}),
					Layer.mock(Grants, {}),
					NodeCrypto.layer
				)
			),
			Layer.provide(
				Layer.succeed(
					Origins,
					Origins.of({
						app: new URL('https://gateway.example.test'),
						domain: Option.some({
							auth: new URL('https://auth.example.test'),
							gateway: new URL('https://gateway.example.test'),
							traces: new URL('https://scope.example.test')
						})
					})
				)
			)
		)
	)
	return {
		gateway: Context.get(context, Gateway),
		reads,
		registry: Context.get(context, McpServer.McpServer),
		reports,
		rows,
		scans,
		targets
	}
})

it.effect(
	'keeps the registered owner on a colliding prefix and does not rescan for its known name',
	Effect.fnUntraced(function* () {
		const owner = connection('a', 'one')
		const other = connection('a__b', 'one')
		const service = yield* setup([owner, other], url =>
			Effect.succeed(peer(Effect.succeed([descriptor(url === owner.url ? 'b__run' : 'run')])))
		)
		assert.isTrue(yield* service.gateway.connected(owner, headers, Option.none()))
		assert.isTrue(yield* service.gateway.connected(other, headers, Option.none()))
		assert.deepStrictEqual(yield* Ref.get(service.reads), [owner.url, other.url])
		assert.deepStrictEqual(yield* Ref.get(service.reports), [
			Discovery.cases.Discovered.make({icons: [], instructions: Option.none(), tools: ['b__run']}),
			Discovery.cases.Discovered.make({icons: [], instructions: Option.none(), tools: []})
		])
		assert.deepStrictEqual(
			Array.map(service.registry.tools, entry => entry.tool.name),
			['a__b__run']
		)
		yield* Ref.set(service.targets, [])
		yield* service.gateway.resolve('a__b__run', headers)
		assert.deepStrictEqual(yield* Ref.get(service.targets), [owner.id])
		assert.strictEqual(yield* Ref.get(service.scans), 0)

		yield* Ref.update(service.rows, HashMap.set<ServerId, ConnectionState>(owner.id, {...owner, status: 'Expired'}))
		yield* Ref.set(service.targets, [])
		assert.instanceOf(yield* Effect.flip(service.gateway.resolve('a__b__run', headers)), AuthError)
		assert.deepStrictEqual(yield* Ref.get(service.targets), [owner.id])
		assert.strictEqual(yield* Ref.get(service.scans), 0)
		assert.deepStrictEqual(yield* Ref.get(service.reads), [owner.url, other.url])
	}, Effect.scoped)
)

it.effect(
	'a replaced generation cannot publish and its successor can update a same-name schema',
	Effect.fnUntraced(function* () {
		const original = connection('a', 'one')
		const replacement = connection('a', 'two')
		const type = yield* Ref.make('string')
		const service = yield* setup([original], () =>
			type.pipe(
				Ref.get,
				Effect.map(current => [descriptor('run', current)]),
				peer,
				Effect.succeed
			)
		)
		assert.isTrue(yield* service.gateway.connected(original, headers, Option.none()))
		yield* Ref.update(service.rows, HashMap.set<ServerId, ConnectionState>(replacement.id, replacement))
		assert.isFalse(yield* service.gateway.connected(original, headers, Option.none()))

		yield* Ref.set(type, 'number')
		assert.isTrue(yield* service.gateway.connected(replacement, headers, Option.none()))
		assert.deepStrictEqual(
			Array.map(service.registry.tools, entry => entry.tool.inputSchema.properties),
			[{value: {type: 'number'}}]
		)
	}, Effect.scoped)
)

function app(name: string, visibility: readonly string[]) {
	return McpSchema.Tool.make({
		_meta: {ui: {resourceUri: 'ui://scope/trace', visibility}},
		inputSchema: {type: 'object'},
		name
	})
}

it.effect(
	"moves an MCP App's page under its own server, once for every tool that names it",
	Effect.fnUntraced(function* () {
		const row = {...connection('scope', 'one'), mode: 'deslop' as const}
		const service = yield* setup([row], () =>
			Effect.succeed(peer(Effect.succeed([app('show_trace', ['model', 'app']), app('trace_waterfall', ['app'])])))
		)
		assert.isTrue(yield* service.gateway.connected(row, headers, Option.none()))
		assert.deepStrictEqual(
			Array.map(service.registry.tools, entry => [entry.tool.name, entry.tool._meta]),
			[
				['scope__show_trace', {ui: {resourceUri: 'ui://scope/scope/trace', visibility: ['model', 'app']}}],
				['scope__trace_waterfall', {ui: {resourceUri: 'ui://scope/scope/trace', visibility: ['app']}}]
			]
		)
		assert.deepStrictEqual(
			Array.map(service.registry.resources, entry => [entry.resource.uri, entry.resource.mimeType]),
			[['ui://scope/scope/trace', 'text/html;profile=mcp-app']]
		)
	}, Effect.scoped)
)

it.effect(
	"keeps a third-party server's page away, since a page can call every tool behind the Gateway",
	Effect.fnUntraced(function* () {
		const row = connection('outside', 'one')
		const service = yield* setup([row], () => Effect.succeed(peer(Effect.succeed([app('show', ['model', 'app'])]))))
		assert.isTrue(yield* service.gateway.connected(row, headers, Option.none()))
		assert.deepStrictEqual(
			Array.map(service.registry.tools, entry => entry.tool._meta),
			[{ui: {visibility: ['model', 'app']}}]
		)
		assert.deepStrictEqual(service.registry.resources, [])
	}, Effect.scoped)
)

const slowFirstRead = Effect.fnUntraced(function* (row: ConnectionState) {
	const started = yield* Deferred.make<void>()
	const resume = yield* Deferred.make<void>()
	const reads = yield* Ref.make(0)

	return {
		resume,
		service: yield* setup([row], () =>
			Effect.succeed(
				peer(
					Effect.gen(function* () {
						if ((yield* Ref.updateAndGet(reads, Number.increment)) !== 1) return [descriptor('new')]
						yield* Deferred.succeed(started, undefined)
						yield* Deferred.await(resume)
						return [descriptor('old')]
					})
				)
			)
		),
		started
	}
})

it.effect(
	'a newer Connect reads its own catalogue and the older attempt cannot report or publish',
	Effect.fnUntraced(function* () {
		const row = connection('a', 'one')
		const pending = yield* slowFirstRead(row)
		const current = yield* Ref.make(true)
		const old = yield* Effect.forkChild(
			pending.service.gateway.connected(
				row,
				headers,
				Option.some(publish =>
					Effect.flatMap(Ref.get(current), isCurrent => {
						if (isCurrent) return Effect.as(publish, true)
						return Effect.succeed(false)
					})
				)
			)
		)
		yield* Deferred.await(pending.started)
		yield* Ref.set(current, false)
		assert.isTrue(yield* pending.service.gateway.connected(row, headers, Option.none()))
		yield* Deferred.succeed(pending.resume, undefined)
		assert.isFalse(yield* Fiber.join(old))
		assert.deepStrictEqual(
			Array.map(pending.service.registry.tools, entry => entry.tool.name),
			['a__new']
		)
		assert.lengthOf(yield* Ref.get(pending.service.reports), 1)
	}, Effect.scoped)
)

it.effect(
	'a discovery started by a list cannot replace the catalogue already confirmed by Connect',
	Effect.fnUntraced(function* () {
		const row = connection('a', 'one')
		const pending = yield* slowFirstRead(row)
		const listing = yield* Effect.forkChild(pending.service.gateway.first(headers))
		yield* Deferred.await(pending.started)
		assert.isTrue(yield* pending.service.gateway.connected(row, headers, Option.none()))
		yield* Deferred.succeed(pending.resume, undefined)
		yield* Fiber.join(listing)
		assert.deepStrictEqual(yield* Ref.get(pending.service.reports), [
			Discovery.cases.Discovered.make({icons: [], instructions: Option.none(), tools: ['new']})
		])
	}, Effect.scoped)
)
