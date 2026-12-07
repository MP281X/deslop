import {Array, DateTime, Effect, Option, Schema, Stream, Struct} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {SqlClient, SqlModel, SqlSchema} from 'effect/sql'

import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {
	Connection,
	ConnectionAccess,
	ConnectionGeneration,
	ConnectionState,
	ConnectionTool,
	McpCall,
	McpUsageServer,
	FailureReason
} from './contract.ts'
import type {ServerId} from './contract.ts'
import {connectionFailure} from './failure.ts'

import {ConnectionGrant} from '#grants/contract.ts'
import {UsageRange} from '#usage/contract.ts'
import {shareUsageWindows, usageWindow} from '#usage/window.ts'

// The server's columns an update writes, to change only some of them.
function editable(connection: Connection) {
	return Struct.pick(connection, Struct.keys(Connection.update.fields))
}

export const removedServer = AuthError.make({
	cause: Option.none(),
	message: 'This MCP was removed. Add it again on the MCP page.',
	reason: AuthReason.cases.Failed.make({})
})

export const connectionStorage = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient
	const reactivity = yield* Reactivity.Reactivity
	const withReactivity = Effect.provideService(Reactivity.Reactivity, reactivity)
	const asStorageAuthError = Effect.mapError(connectionFailure('MCP storage failed'))
	const connections = yield* SqlModel.makeRepository(Connection, {
		idColumn: 'id',
		spanPrefix: 'Connections',
		tableName: Connection.table
	})
	// Each server's row with its status as of `now`, and the tools its last discovery listed.
	function states(now: typeof DateTimeUtcFromFiniteMillis.Encoded, options: {readonly slim: boolean}) {
		const table = sql(Connection.table)
		const names = sql`coalesce((SELECT json_group_array(name) FROM (
				SELECT name FROM ${sql(ConnectionTool.table)} WHERE serverId = ${table}.id ORDER BY position
			)), '[]') AS names`
		return sql`
					SELECT ${options.slim ? sql`generation, id, name, url, mode` : sql`${table}.*, ${names}`}, CASE
						WHEN mode <> 'oauth' THEN 'Connected'
						WHEN serverId IS NULL THEN 'Not connected'
						WHEN expiresAt <= ${now} AND refreshToken IS NULL THEN 'Expired'
						ELSE 'Connected'
					END AS status
					FROM ${sql(Connection.table)} LEFT JOIN ${sql(ConnectionGrant.table)} ON serverId = id
				`
	}
	// In the order they were added.
	const listStates = SqlSchema.findAll({
		Request: DateTimeUtcFromFiniteMillis,
		Result: ConnectionState,
		execute: now => sql`${states(now, {slim: false})} ORDER BY ${sql(Connection.table)}.rowid`
	})
	const findState = SqlSchema.findOneOption({
		Request: Schema.Struct({id: Connection.fields.id, now: DateTimeUtcFromFiniteMillis}),
		Result: ConnectionState,
		execute: request => sql`${states(request.now, {slim: false})} WHERE id = ${request.id}`
	})
	const findTarget = SqlSchema.findOneOption({
		Request: Schema.Struct({id: Connection.fields.id, now: DateTimeUtcFromFiniteMillis}),
		Result: ConnectionAccess,
		execute: request => sql`${states(request.now, {slim: true})} WHERE id = ${request.id}`
	})
	const findTaken = SqlSchema.findAll({
		Request: Schema.Struct(Struct.pick(Connection.fields, ['id', 'url'])),
		Result: Schema.Struct(Struct.pick(Connection.fields, ['id', 'url'])),
		execute: request =>
			sql`SELECT id, url FROM ${sql(Connection.table)} WHERE id = ${request.id} OR url = ${request.url}`
	})
	const deleteConnection = SqlSchema.findAll({
		Request: Connection.fields.id,
		Result: Schema.Struct(Struct.pick(Connection.fields, ['id'])),
		execute: id => sql`DELETE FROM ${sql(Connection.table)} WHERE id = ${id} RETURNING id`
	})
	const deleteTools = SqlSchema.void({
		Request: Connection.fields.id,
		execute: id => sql`DELETE FROM ${sql(ConnectionTool.table)} WHERE serverId = ${id}`
	})
	const insertTools = SqlSchema.void({
		Request: Schema.NonEmptyArray(
			Schema.Struct({name: Schema.String, position: Schema.Int, serverId: Connection.fields.id})
		),
		execute: rows => sql`INSERT INTO ${sql(ConnectionTool.table)} ${sql.insert(rows)}`
	})
	const saveGrant = SqlSchema.void({
		Request: ConnectionGrant.insert,
		execute: row => sql`INSERT OR REPLACE INTO ${sql(ConnectionGrant.table)} ${sql.insert(row)}`
	})
	const countCall = SqlSchema.void({
		Request: Schema.Struct({...McpCall.fields, generation: ConnectionGeneration}),
		execute: request => sql`
					INSERT INTO ${sql(McpCall.table)} (serverId, at)
					SELECT id, ${request.at} FROM ${sql(Connection.table)}
					WHERE id = ${request.serverId} AND generation = ${request.generation}
				`
	})
	// Every server, with its calls summed into the range's buckets.
	const listCalls = SqlSchema.findAll({
		Request: UsageRange,
		Result: Schema.Struct({...McpUsageServer.fields, series: Schema.fromJsonString(McpUsageServer.fields.series)}),
		execute: range => sql`
					SELECT id, generation, (
						SELECT json_group_array(json_object('at', at, 'calls', calls)) FROM (
							SELECT at - at % ${range.size} AS at, count(*) AS calls FROM ${sql(McpCall.table)}
							WHERE serverId = ${sql(Connection.table)}.id AND at >= ${range.from} AND at < ${range.to}
							GROUP BY 1 ORDER BY 1
						)
					) AS series
					FROM ${sql(Connection.table)}
					ORDER BY rowid
				`
	})

	// The server as it is now, if it is still the one a piece of work began with.
	function current(id: ServerId, generation: ConnectionGeneration) {
		return connections
			.findById(id)
			.pipe(Effect.catchNoSuchElement, Effect.map(Option.filter(found => found.generation === generation)))
	}

	return {
		authorize: Effect.fnUntraced(
			function* (
				generation: ConnectionGeneration,
				grant: typeof ConnectionGrant.insert.Type,
				options: {awaitingDiscovery: boolean}
			) {
				if (options.awaitingDiscovery) {
					const found = Option.getOrUndefined(yield* current(grant.serverId, generation))
					if (found === undefined) return yield* removedServer
					if (Option.isNone(found.error)) {
						yield* connections.updateVoid({
							...editable(found),
							error: Option.some(FailureReason.cases.Unavailable.make({}))
						})
					}
				} else if (
					!Option.exists(
						yield* findTarget({id: grant.serverId, now: yield* DateTime.now}),
						target => target.generation === generation
					)
				) {
					return yield* removedServer
				}
				yield* saveGrant(grant)
			},
			Reactivity.mutation(['connections']),
			sql.withTransaction,
			withReactivity,
			asStorageAuthError
		),
		// The server is read again inside the write, so one removed or replaced meanwhile is left alone.
		change: Effect.fnUntraced(
			function* (
				id: ServerId,
				generation: ConnectionGeneration,
				patch: (connection: Connection) => Partial<typeof Connection.update.Type>
			) {
				const found = Option.getOrUndefined(yield* current(id, generation))
				if (found === undefined) return yield* removedServer
				const before = editable(found)
				const after = {...before, ...patch(found)}
				if (Schema.toEquivalence(Connection.update)(before, after)) return
				yield* Reactivity.mutation(connections.updateVoid(after), ['connections'])
			},
			sql.withTransaction,
			withReactivity,
			asStorageAuthError
		),
		connections,
		countCall,
		deleteConnection,
		findState,
		findTaken,
		findTarget,
		listStates,
		reports: yield* shareUsageWindows((period: TimeFrame) =>
			Stream.provideService(
				usageWindow(period, ['connectionCalls'], range =>
					Effect.mapError(listCalls(range), connectionFailure('MCP storage failed'))
				),
				Reactivity.Reactivity,
				reactivity
			)
		),
		// The names a discovery listed replace the last ones, only while the server is still the one it began with.
		setTools: Effect.fnUntraced(
			function* (id: ServerId, generation: ConnectionGeneration, names: readonly string[]) {
				if (Option.isNone(yield* current(id, generation))) return yield* removedServer
				yield* deleteTools(id)
				if (Array.isReadonlyArrayNonEmpty(names)) {
					yield* insertTools(Array.map(names, (name, position) => ({name, position, serverId: id})))
				}
			},
			sql.withTransaction,
			withReactivity,
			asStorageAuthError
		)
	}
})
