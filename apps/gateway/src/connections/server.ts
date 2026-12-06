import {
	Array,
	Boolean,
	Config,
	Context,
	DateTime,
	Duration,
	Effect,
	Function,
	Layer,
	Match,
	Option,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {SecureRandom} from 'effect/crypto'
import {Base64Url} from 'effect/encoding'
import type {Headers} from 'effect/http'
import {Reactivity} from 'effect/reactivity'
import {Model} from 'effect/schema'
import {Migrator, SqlClient} from 'effect/sql'

import {AuthError} from '@deslop/runtime/shared/auth'
import type {Admin} from '@deslop/runtime/shared/auth'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {ConnectionGeneration, ServerHost, ServerId} from './contract.ts'
import type {
	ConnectionItem,
	Discovery,
	McpUsageReport,
	ServerIdentity,
	ServerUrl,
	WatchedConnection,
	ConnectionAccess,
	ConnectionState,
	Connection
} from './contract.ts'
import {makeDiscovery} from './discovery.ts'
import {connectionFailure} from './failure.ts'
import {serverName} from './metadata.ts'
import {migrations} from './migrations.ts'
import {connectionStorage, removedServer} from './storage.ts'

import type {ConnectionGrant} from '#grants/contract.ts'
import {Upstreams} from '#upstreams/server.ts'
import type {UsageRange} from '#usage/contract.ts'

declare module 'effect/reactivity/Reactivity' {
	interface Keys {
		readonly connections: never
		readonly connectionCalls: never
	}
}

export const gatewayUrl = Config.String('APP_URL')

const asStorageAuthError = Effect.mapError(connectionFailure('MCP storage failed'))

// A server removed since it was listed answers as removed, not as missing storage.
function existing<A, E>(found: Effect.Effect<Option.Option<A>, E>) {
	return pipe(
		found,
		asStorageAuthError,
		Effect.flatMap(Option.match({onNone: () => Effect.fail(removedServer), onSome: Effect.succeed}))
	)
}

// fallow-ignore-next-line unused-export -- The projection test checks no connector URL reaches clients without a database.
export function connectionItem(row: ConnectionState): ConnectionItem {
	return {
		...Struct.pick(row, ['error', 'icons', 'id', 'name', 'status', 'tools']),
		host: ServerHost.make(new URL(row.url).hostname)
	}
}

export class Connections extends Context.Service<
	Connections,
	{
		readonly add: (
			url: ServerUrl,
			user: Admin,
			headers: Headers.Headers
		) => Effect.Effect<ConnectionItem & ServerIdentity, AuthError>
		// New tokens land with the client they were issued to; only discovery clears the server's last failure.
		readonly authorize: (
			generation: ConnectionGeneration,
			grant: typeof ConnectionGrant.insert.Type,
			awaitingDiscovery: boolean
		) => Effect.Effect<void, AuthError>
		// Counted only while the server is the one the call began with.
		readonly called: (id: ServerId, generation: ConnectionGeneration) => Effect.Effect<void>
		// The server is read again inside the write, so one removed or replaced meanwhile is left alone.
		readonly change: (
			id: ServerId,
			generation: ConnectionGeneration,
			patch: (connection: Connection) => Partial<typeof Connection.update.Type>
		) => Effect.Effect<void, AuthError>
		readonly definitions: Effect.Effect<ConnectionState[], AuthError>
		readonly get: (id: ServerId) => Effect.Effect<ConnectionState, AuthError>
		readonly remove: (id: ServerId, user: Admin) => Effect.Effect<void, AuthError>
		readonly report: (
			id: ServerId,
			generation: ConnectionGeneration,
			outcome: Discovery
		) => Effect.Effect<void, AuthError>
		readonly target: (id: ServerId) => Effect.Effect<ConnectionAccess, AuthError>
		// Each proxied call, summed into the period's buckets by server, in a window that reopens at each bucket boundary.
		readonly usage: (
			period: TimeFrame,
			admin: Admin
		) => Stream.Stream<{range: UsageRange; report: McpUsageReport}, AuthError>
		readonly watch: (user: Admin) => Stream.Stream<WatchedConnection[], AuthError>
	}
>()('@deslop/gateway/connections/server/Connections') {
	static readonly make = Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		// Writes tell this Reactivity of their commits, so callers need none of their own.
		const withReactivity = Effect.provideService(Reactivity.Reactivity, yield* Reactivity.Reactivity)
		const origin = yield* gatewayUrl
		const parent = pipe(String.split(new URL(origin).hostname, '.'), Array.drop(1), Array.join('.'))
		const upstreams = yield* Upstreams
		const discover = yield* makeDiscovery
		const storage = yield* connectionStorage
		const nonce = Effect.map((yield* SecureRandom.SecureRandom).randomBytes(32), Base64Url.encode)

		const get = Effect.fn('Connections.get')(function* (id: ServerId) {
			return yield* existing(storage.findState({id, now: yield* DateTime.now}))
		})
		const definitions = pipe(
			DateTime.now,
			Effect.flatMap(now => asStorageAuthError(storage.listStates(now))),
			Effect.withSpan('Connections.definitions')
		)
		const list = Effect.map(
			definitions,
			Array.map(row => ({...connectionItem(row), addedAt: row.addedAt, generation: row.generation}))
		)

		return Connections.of({
			add: Effect.fn('Connections.add')(
				function* (input: ServerUrl, _user: Admin, headers: Headers.Headers) {
					const url = new URL(input).href
					if (new URL(url).origin === origin) {
						return yield* AuthError.make({message: 'The gateway cannot connect to itself'})
					}
					const added = AuthError.make({message: 'This MCP has already been added.'})
					const base = ServerId.make(serverName(url) || 'mcp')
					const taken = yield* asStorageAuthError(storage.findTaken({id: base, url}))
					if (Array.some(taken, row => row.url === url)) return yield* added
					const suffix = pipe(
						yield* nonce,
						String.toLowerCase,
						String.replaceAll(/[^a-z0-9]/gu, ''),
						String.slice(0, 6)
					)
					const id = pipe(
						taken,
						Array.some(row => row.id === base),
						Boolean.match({onFalse: () => base, onTrue: () => ServerId.make(`${base}-${suffix}`)})
					)
					const row = yield* pipe(
						discover(
							{generation: ConnectionGeneration.make(yield* nonce), id, name: String.capitalize(base), url},
							headers,
							parent
						),
						// Discovery takes seconds, so the URL and id are checked again where the server is saved.
						Effect.flatMap(
							Effect.fnUntraced(
								function* (connection) {
									if (Array.isReadonlyArrayNonEmpty(yield* storage.findTaken({id, url}))) return yield* added
									const saved = {...connection, addedAt: Model.Override(yield* DateTime.now)}
									yield* storage.connections.insertVoid(saved)
									return saved
								},
								Reactivity.mutation(['connections', 'connectionCalls']),
								sql.withTransaction,
								withReactivity
							)
						),
						// Until its row is saved nothing else could end the session discovery opened.
						Effect.onError(() => upstreams.forget(url))
					)
					return {
						...connectionItem({
							...row,
							status: Boolean.match(row.mode === 'oauth', {
								onFalse: Function.constant('Connected' as const),
								onTrue: Function.constant('Not connected' as const)
							})
						}),
						generation: row.generation
					}
				},
				Effect.scoped,
				Effect.timeout(Duration.seconds(20)),
				Effect.mapError(
					connectionFailure('Cannot add this MCP. Check its public HTTPS URL and OAuth discovery support')
				)
			),
			authorize: storage.authorize,
			called: Effect.fn('Connections.called')(function* (id, generation) {
				yield* Effect.annotateCurrentSpan('serverId', id)
				yield* pipe(
					storage.countCall({at: yield* DateTime.now, generation, serverId: id}),
					Reactivity.mutation(['connectionCalls']),
					withReactivity,
					Effect.catchCause(cause => Effect.logWarning('MCP usage could not be recorded', cause))
				)
			}),
			change: storage.change,
			definitions,
			get,
			// The server's grant and calls go with it.
			remove: Effect.fn('Connections.remove')(function* (id: ServerId) {
				const connection = yield* get(id)

				if (
					Array.isReadonlyArrayEmpty(
						yield* pipe(
							storage.deleteConnection(id),
							Reactivity.mutation(['connections', 'connectionCalls']),
							withReactivity,
							Effect.mapError(connectionFailure('Cannot change this MCP connection'))
						)
					)
				) {
					return yield* removedServer
				}
				yield* upstreams.forget(connection.url)
			}),
			report: Effect.fn('Connections.report')(function* (id, generation, outcome) {
				yield* Effect.annotateCurrentSpan({outcome: outcome._tag, serverId: id})
				yield* storage.change(id, generation, () =>
					Match.valueTags(outcome, {
						Discovered: discovered => ({
							error: Option.none(),
							icons: discovered.icons,
							instructions: discovered.instructions,
							tools: Array.length(discovered.tools)
						}),
						Failed: failure => ({error: Option.some(failure.error)})
					})
				)
			}),
			target: Effect.fn('Connections.target')(function* (id: ServerId) {
				return yield* existing(storage.findTarget({id, now: yield* DateTime.now}))
			}),
			usage: period =>
				Stream.withSpan(storage.reports(period), 'Connections.usage', {attributes: {period, 'rpc.stream': true}}),
			// The list is read again after each change and once a minute, so an expired provider shows as expired.
			watch: user =>
				pipe(
					sql.reactive(['connections'], list),
					Stream.merge(
						pipe(
							Stream.tick(Duration.minutes(1)),
							Stream.drop(1),
							Stream.mapEffect(() => list)
						)
					),
					// A slow reader gets only the newest list.
					Stream.buffer({capacity: 1, strategy: 'sliding'}),
					Stream.withSpan('Connections.watch', {attributes: {'rpc.stream': true, userId: user.id}})
				)
		})
	})

	// The tables this service owns, made and changed at start in one transaction; one statement per `sql` call, since SQLite runs only the first statement of a string.
	static readonly migrations = Layer.effectDiscard(
		Migrator.make({})({loader: Migrator.fromRecord(migrations), table: 'connections_migrations'})
	)

	static readonly layer = Layer.provide(Layer.effect(Connections, Connections.make), Connections.migrations)
}
