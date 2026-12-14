import {String, Function, Option, Result, Schema, Struct, pipe} from 'effect'

import {Url} from 'effect/http'
import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {AuthError, RpcAdmin, RpcMember} from '@deslop/runtime/shared/auth'
import {DateTimeUtcFromFiniteMillis, TimeFrame} from '@deslop/runtime/shared/time'

import {UsageRange} from '#usage/contract.ts'

export type ServerId = typeof ServerId.Type
export const ServerId = pipe(
	Schema.String,
	Schema.check(Schema.isPattern(/^[a-z0-9][a-z0-9_-]{0,23}$/u)),
	Schema.brand('ServerId')
)

export type ConnectionGeneration = typeof ConnectionGeneration.Type
export const ConnectionGeneration = pipe(Schema.NonEmptyString, Schema.brand('ConnectionGeneration'))

export type ServerUrl = typeof ServerUrl.Type
export const ServerUrl = Schema.NonEmptyString.check(
	Schema.isMaxLength(2048),
	Schema.makeFilter(
		(value: string) =>
			Option.exists(
				Result.getSuccess(Url.fromString(value)),
				url =>
					url.protocol === 'https:' &&
					String.isEmpty(url.username) &&
					String.isEmpty(url.password) &&
					String.isEmpty(url.hash)
			),
		{expected: 'a public HTTPS URL without credentials or a fragment'}
	)
)

export class ServerIcon extends Schema.Class<ServerIcon, {readonly brand: unique symbol}>('gateway/ServerIcon')({
	src: Schema.String,
	theme: Schema.OptionFromOptionalKey(Schema.Literals(['light', 'dark']))
}) {}

export type ConnectionStatus = typeof ConnectionStatus.Type
// Deslop servers take the caller's token and public ones none, so only a third-party server needs a grant; one without a refresh token cannot be renewed once it expires.
export const ConnectionStatus = Schema.Literals([
	'Connected',
	'Not connected',
	'Expired',
	'Renewal due',
	'Renewal unconfirmed'
])

export function callable(server: {readonly status: ConnectionStatus}) {
	return server.status === 'Connected' || server.status === 'Renewal due'
}

export type FailureReason = typeof FailureReason.Type
export const FailureReason = Schema.TaggedUnion({
	AuthorizationDeclined: {},
	AwaitingDiscovery: {},
	HttpStatus: {code: Schema.Int},
	InvalidCallback: {},
	InvalidResponse: {},
	Refused: {},
	RenewalUnconfirmed: {},
	Timeout: {},
	Unauthorized: {},
	Unavailable: {},
	Unknown: {}
})

export function failureMessage(reason: FailureReason) {
	return FailureReason.match(reason, {
		AuthorizationDeclined: Function.constant('Provider declined authorization'),
		AwaitingDiscovery: Function.constant('Checking tools…'),
		HttpStatus: value => `Server returned HTTP ${value.code}`,
		InvalidCallback: Function.constant('Sign-in response did not match this server'),
		InvalidResponse: Function.constant('Invalid provider response'),
		Refused: Function.constant('The connection was refused'),
		RenewalUnconfirmed: Function.constant('Renewal unconfirmed. Sign in again'),
		Timeout: Function.constant('It did not answer in time'),
		Unauthorized: Function.constant('Authorization was refused'),
		Unavailable: Function.constant('Connection unavailable'),
		Unknown: Function.constant('It failed for an unknown reason')
	})
}

// A server as the page shows it.
export type ServerHost = typeof ServerHost.Type
export const ServerHost = pipe(
	Schema.NonEmptyString,
	Schema.check(
		Schema.makeFilter(
			(value: string) =>
				Option.exists(Result.getSuccess(Url.fromString(`https://${value}/`)), url => url.hostname === value),
			{expected: 'a hostname without a port, path or credentials'}
		)
	),
	Schema.brand('ServerHost')
)

export class ConnectionItem extends Schema.Class<ConnectionItem, {readonly brand: unique symbol}>(
	'gateway/ConnectionItem'
)({
	error: Model.optionalOption(FailureReason),
	host: ServerHost,
	id: ServerId,
	name: Schema.NonEmptyString,
	// The tools the last discovery listed, in its order.
	names: Schema.Array(Schema.String),
	status: ConnectionStatus,
	tools: Schema.Int
}) {
	// A server's row as the page lists it, named by its host.
	static of(row: ConnectionState) {
		return ConnectionItem.make({
			...Struct.pick(row, ['error', 'id', 'name', 'names', 'status', 'tools']),
			host: ServerHost.make(new URL(row.url).hostname)
		})
	}
}

// A server as the page watches it; when it was added lets the open Duo's second pane open the newest.
export class WatchedConnection extends Schema.Class<WatchedConnection, {readonly brand: unique symbol}>(
	'gateway/WatchedConnection'
)({...ConnectionItem.fields, addedAt: DateTimeUtcFromFiniteMillis, generation: ConnectionGeneration}) {
	static of(row: ConnectionState) {
		return WatchedConnection.make({
			...Struct.pick(row, ['addedAt', 'error', 'generation', 'id', 'name', 'names', 'status', 'tools']),
			host: ServerHost.make(new URL(row.url).hostname)
		})
	}
}

export class McpUsageBucket extends Schema.Class<McpUsageBucket, {readonly brand: unique symbol}>(
	'gateway/McpUsageBucket'
)({at: DateTimeUtcFromFiniteMillis, calls: Schema.Int}) {}
export class McpUsageServer extends Schema.Class<McpUsageServer, {readonly brand: unique symbol}>(
	'gateway/McpUsageServer'
)({id: ServerId, series: Schema.Array(McpUsageBucket)}) {}
export type McpUsageReport = typeof McpUsageReport.Type
export const McpUsageReport = Schema.Array(McpUsageServer)
export class McpUsageWindow extends Schema.Class<McpUsageWindow, {readonly brand: unique symbol}>(
	'gateway/McpUsageWindow'
)({range: UsageRange, report: McpUsageReport}) {}

export type ServerIdentity = typeof ServerIdentity.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- a view that the wider connection rows passed for it satisfy
export const ServerIdentity = Schema.Struct(Struct.pick(WatchedConnection.fields, ['id', 'generation']))
export const ConnectionsRpcs = RpcGroup.make(
	Rpc.make('connections.add', {error: AuthError, payload: {url: ServerUrl}, success: ConnectionItem}),
	Rpc.make('connections.usage', {error: AuthError, payload: TimeFrame, stream: true, success: McpUsageWindow}),
	Rpc.make('connections.watch', {error: AuthError, stream: true, success: Schema.Array(WatchedConnection)})
)
	.middleware(RpcAdmin)
	.middleware(RpcMember)

export class UpstreamError extends Schema.TaggedError<UpstreamError, {readonly brand: unique symbol}>()(
	'UpstreamError',
	{cause: Schema.Defect()}
) {}

// A failed upstream exchange reduced to a fixed reason before any log or span sees it, since an upstream's own text can carry a body or a token. Only a session the server no longer knows, or a refused bearer, proves the request never ran.
export class UpstreamExchangeError extends Schema.TaggedError<UpstreamExchangeError, {readonly brand: unique symbol}>()(
	'UpstreamExchangeError',
	{expired: Schema.Boolean, reason: FailureReason, unauthorized: Schema.Boolean, uncertain: Schema.Boolean}
) {}

// One MCP server everyone with access shares, as its last discovery found it.
export class Connection extends Model.Class<Connection>('Connection')({
	addedAt: Model.DateTimeInsertFromNumber,
	error: Model.FieldOption(Model.JsonFromString(FailureReason)),
	// Made when the server is added: work begun for a server that was removed and added again never lands on the new one.
	generation: ConnectionGeneration,
	icons: Model.JsonFromString(Schema.Array(ServerIcon)),
	id: ServerId,
	instructions: Model.FieldOption(Schema.String),
	// A third-party server's authorization server, whose metadata each connection reads again, and the scope it asks for.
	issuer: Model.FieldOption(ServerUrl),
	mode: Schema.Literals(['oauth', 'public', 'deslop']),
	name: Schema.NonEmptyString,
	scope: Model.FieldOption(Schema.String),
	// How many tools the server lists.
	tools: Schema.Int,
	url: ServerUrl
}) {
	static readonly table = 'connections'
}

// The tools a server's last discovery listed, in its order.
export class ConnectionTool extends Model.Class<ConnectionTool>('ConnectionTool')({
	name: Schema.String,
	position: Schema.Int,
	serverId: ServerId
}) {
	static readonly table = 'connection_tools'
}

// One proxied tool call; the usage sweep deletes it after thirty days.
export class McpCall extends Model.Class<McpCall>('McpCall')({at: Schema.DateTimeUtcFromMillis, serverId: ServerId}) {
	static readonly table = 'mcp_calls'
}

// A server's row and its status as of the read.
export type ConnectionState = typeof ConnectionState.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- a Connection row widened by its read, passed wherever a Connection or its views are expected
export const ConnectionState = Schema.Struct({
	...Connection.fields,
	names: Schema.fromJsonString(Schema.Array(Schema.String)),
	status: ConnectionStatus
})

export type ConnectionTarget = typeof ConnectionTarget.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- a view that the wider connection rows passed for it satisfy
export const ConnectionTarget = Schema.Struct(Struct.pick(Connection.fields, ['generation', 'id', 'name', 'url']))
export type ConnectionAccess = typeof ConnectionAccess.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- a view that the wider connection rows passed for it satisfy
export const ConnectionAccess = Schema.Struct({
	...ConnectionTarget.fields,
	mode: ConnectionState.fields.mode,
	status: ConnectionStatus
})

// What a discovery found: its tools and instructions clear an earlier failure; a failure keeps the last ones.
export type Discovery = typeof Discovery.Type
export const Discovery = Schema.TaggedUnion({
	Discovered: {
		icons: Schema.Array(ServerIcon),
		instructions: Schema.OptionFromOptionalKey(Schema.String),
		tools: Schema.Array(Schema.String)
	},
	Failed: {error: FailureReason}
})
