import {Array, DateTime, Effect, Equal, Option, Predicate, Schema, Stream, Struct, pipe} from 'effect'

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
	McpUsageWindow,
	FailureReason
} from './contract.ts'
import type {ServerId} from './contract.ts'
import {asStorageAuthError} from './failure.ts'

import {ConnectionGrant} from '#grants/contract.ts'
import type {GrantOwner, IssuedGrant} from '#grants/contract.ts'
import {UsageRange} from '#usage/contract.ts'
import {shareUsageWindows, usageWindow} from '#usage/window.ts'

// The server's columns an update writes, to change only some of them.
function editable(connection: Connection) {
	return Struct.pick(connection, Struct.keys(Connection.update.fields))
}

// What a report may change: a server's identity, address and sign-in are fixed for its generation.
export type ConnectionReport = typeof ConnectionReport.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- a partial patch its callers spell inline
export const ConnectionReport = Schema.Struct(
	pipe(
		Connection.update.fields,
		Struct.pick(['error', 'icons', 'instructions', 'tools']),
		Struct.map(Schema.optionalKey)
	)
)

// Whether the server is still the one a sign-in began with: same generation, still signed in to by OAuth at the same issuer and scope.
function ownedBy(found: Connection, owner: GrantOwner) {
	return (
		found.generation === owner.generation &&
		found.mode === 'oauth' &&
		Option.contains(found.issuer, owner.issuer) &&
		Option.contains(found.scope, owner.scope)
	)
}

export const removedServer = AuthError.make({
	message: 'This MCP was removed. Add it again on the MCP page.',
	reason: AuthReason.cases.Failed.make({})
})

export const connectionStorage = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient
	const reactivity = yield* Reactivity.Reactivity
	const withReactivity = Effect.provideService(Reactivity.Reactivity, reactivity)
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
						WHEN renewalPending THEN 'Renewal unconfirmed'
						WHEN expiresAt <= ${now} AND refreshToken IS NULL THEN 'Expired'
						WHEN expiresAt <= ${now} THEN 'Renewal due'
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
		Request: Schema.Struct(Struct.pick(Connection.fields, ['id', 'generation'])),
		Result: Schema.Struct(Struct.pick(Connection.fields, ['id'])),
		execute: row =>
			sql`DELETE FROM ${sql(Connection.table)} WHERE id = ${row.id} AND generation = ${row.generation} RETURNING id`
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
					SELECT id, (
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

	const listServers = Effect.fnUntraced(function* (range: UsageRange) {
		return Array.map(yield* listCalls(range), server => McpUsageServer.make(server))
	})

	return {
		// The server is read again inside the write, so one removed or replaced meanwhile is left alone.
		change: Effect.fnUntraced(
			function* (
				id: ServerId,
				generation: ConnectionGeneration,
				patch: (connection: Connection) => ConnectionReport,
				names: Option.Option<readonly string[]> = Option.none()
			) {
				const found = Option.getOrUndefined(yield* findState({id, now: yield* DateTime.now}))
				if (Predicate.isUndefined(found) || found.generation !== generation) return yield* removedServer
				const before = editable(found)
				const after = {...before, ...patch(found)}
				const changed = !Schema.toEquivalence(Connection.update)(before, after)
				const renamed = Option.filter(names, next => !Equal.equals(found.names, next))
				if (!changed && Option.isNone(renamed)) return
				if (changed) yield* connections.updateVoid(after)
				if (Option.isSome(renamed)) {
					yield* deleteTools(id)
					if (Array.isReadonlyArrayNonEmpty(renamed.value)) {
						yield* insertTools(Array.map(renamed.value, (name, position) => ({name, position, serverId: id})))
					}
				}
				yield* Reactivity.invalidate(['connections'])
			},
			sql.withTransaction,
			withReactivity,
			asStorageAuthError
		),
		// A sign-in's tokens replace the server's grant only while the server is still the one that sign-in began with; only discovery clears the failure it shows meanwhile.
		connect: Effect.fnUntraced(
			function* (owner: GrantOwner, grant: IssuedGrant) {
				const found = Option.getOrUndefined(yield* Effect.catchNoSuchElement(connections.findById(owner.id)))
				if (Predicate.isUndefined(found) || !ownedBy(found, owner)) return yield* removedServer
				if (Option.isNone(found.error)) {
					yield* connections.updateVoid({
						...editable(found),
						error: Option.some(FailureReason.cases.AwaitingDiscovery.make({}))
					})
				}
				yield* saveGrant({
					accessToken: grant.accessToken,
					clientId: grant.clientId,
					expiresAt: grant.expiresAt,
					refreshToken: grant.refreshToken,
					renewalPending: false,
					serverId: owner.id,
					tokenEndpoint: grant.tokenEndpoint
				})
			},
			Reactivity.mutation(['connections']),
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
			usageWindow(period, ['connectionCalls'], range => asStorageAuthError(listServers(range))).pipe(
				Stream.map(window => McpUsageWindow.make(window)),
				Stream.provideService(Reactivity.Reactivity, reactivity)
			)
		)
	}
})
