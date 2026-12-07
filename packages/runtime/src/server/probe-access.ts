import {Array, Option, Schema} from 'effect'

import {IPHONE_UPDATE_PATH} from '#shared/iphone-update-path.ts'

type Caller = typeof Caller.Type
export const Caller = Schema.Literals(['anonymous', 'member'])
export type Identity = typeof Identity.Type
const Identity = Schema.Union([Caller, Schema.Literal('admin')])

type Fixture = typeof Fixture.Type
export const Fixture = Schema.TaggedUnion({
	Refusal: {observed: Schema.String, reason: Schema.String},
	Unsupported: {reason: Schema.String}
})

export type Access = {
	readonly app: string
	readonly callers: readonly Identity[]
	readonly fixture: Option.Option<Fixture>
	readonly surface: string
}

// Member APIs admit a person, not an anonymous caller; every unnamed surface must refuse both. An admin entry names a scratch-safe admin operation the probe runs as admin.
export const publicAccess: readonly Access[] = [
	...Array.map(
		[
			'GET /api/runtime',
			'GET /icon',
			'GET /favicon.ico',
			'GET /manifest.webmanifest',
			'GET /assets/*',
			'GET /*',
			'GET /api/rpc',
			'GET /auth/sign-in'
		],
		surface => ({app: '*', callers: Caller.literals, fixture: Option.none(), surface: `http ${surface}`})
	),
	{
		app: '*',
		callers: Caller.literals,
		fixture: Option.some(
			Fixture.cases.Unsupported.make({
				reason: 'Shared sign-out needs a running Auth issuer; the probe never calls a live issuer'
			})
		),
		surface: 'http POST /auth/sign-out'
	},
	{app: '*', callers: ['member'], fixture: Option.none(), surface: 'http GET /api/account'},
	{app: '*', callers: ['member'], fixture: Option.none(), surface: `http GET ${IPHONE_UPDATE_PATH}`},
	{app: '*', callers: ['member'], fixture: Option.none(), surface: `http GET ${IPHONE_UPDATE_PATH}/assets/:hash`},
	...Array.map(['POST /mcp', 'GET /mcp', 'DELETE /mcp', 'PUT /mcp', 'PATCH /mcp', 'OPTIONS /mcp'], surface => ({
		app: '*',
		callers: ['member'] as const,
		fixture: Option.none(),
		surface: `http ${surface}`
	})),
	{
		app: 'auth',
		callers: Caller.literals,
		fixture: Option.none(),
		surface: 'http GET /.well-known/apple-app-site-association'
	},
	...Array.map(['GET /sign-in', 'POST /sign-out'], surface => ({
		app: 'auth',
		callers: Caller.literals,
		fixture: Option.some(
			Fixture.cases.Refusal.make({
				observed: 'HTTP 403: Invalid return URL',
				reason: "Auth returns only to an HTTPS page under its domain, which the probe's loopback origin is not"
			})
		),
		surface: `http ${surface}`
	})),
	{
		app: 'auth',
		callers: Caller.literals,
		fixture: Option.some(
			Fixture.cases.Refusal.make({
				observed: 'HTTP 401: The sign-in expired or began in another browser',
				reason: 'GitHub returns only to a login state Auth issued'
			})
		),
		surface: 'http GET /auth/github/callback'
	},
	{
		app: 'auth',
		callers: Caller.literals,
		fixture: Option.some(
			Fixture.cases.Refusal.make({
				observed: 'Sign in first',
				reason: 'Auth names its own caller from real credentials, which fixture identities lack'
			})
		),
		surface: 'rpc people.account'
	},
	...Array.map(['sessions.watch', 'sessions.requests', 'sessions.end'], name => ({
		app: 'auth',
		callers: ['member'] as const,
		fixture: Option.none(),
		surface: `rpc ${name}`
	})),
	...Array.map(['metrics.watch', 'metrics.app', 'inventory.watch', 'push.register'], name => ({
		app: 'deploy',
		callers: ['member'] as const,
		fixture: Option.none(),
		surface: `rpc ${name}`
	})),
	...Array.map(['list_apps', 'read_resource_history'], name => ({
		app: 'deploy',
		callers: ['member'] as const,
		fixture: Option.none(),
		surface: `tool ${name}`
	})),
	...Array.map(['ai-proxy.key', 'ai-proxy.setKey', 'ai-metering.usage', 'ai-metering.keyUsage'], name => ({
		app: 'gateway',
		callers: ['member'] as const,
		fixture: Option.none(),
		surface: `rpc ${name}`
	})),
	...Array.map(['list_mcp_connections', 'remove_ai_key'], name => ({
		app: 'gateway',
		callers: ['member'] as const,
		fixture: Option.none(),
		surface: `tool ${name}`
	})),
	{app: 'gateway', callers: Caller.literals, fixture: Option.none(), surface: 'http GET /oauth/client.json'},
	{app: 'gateway', callers: ['member'], fixture: Option.none(), surface: 'http * /ai/*'},
	...Array.map(
		['chapters.events', 'chapters.manifest', 'chapters.progress', 'chapters.repair', 'push.register', 'chapters.write'],
		name => ({app: 'opm', callers: ['member'] as const, fixture: Option.none(), surface: `rpc ${name}`})
	),
	{app: 'portfolio', callers: Caller.literals, fixture: Option.none(), surface: 'http GET /cv'},
	...Array.map(['presence.join', 'presence.move'], name => ({
		app: 'portfolio',
		callers: Caller.literals,
		fixture: Option.none(),
		surface: `rpc ${name}`
	})),
	...Array.map(['POST /v1/traces', 'POST /v1/logs', 'OPTIONS /v1/*'], surface => ({
		app: 'scope',
		callers: Caller.literals,
		fixture: Option.none(),
		surface: `http ${surface}`
	})),
	...Array.map(
		['telemetry.watch', 'telemetry.trace', 'telemetry.diagnostic', 'telemetry.searchLogs', 'activity.watch'],
		name => ({app: 'scope', callers: ['member'] as const, fixture: Option.none(), surface: `rpc ${name}`})
	),
	...Array.map(
		['list_operations', 'search_traces', 'read_trace', 'search_logs', 'measure_latency', 'check_ingestion'],
		name => ({app: 'scope', callers: ['member'] as const, fixture: Option.none(), surface: `tool ${name}`})
	),
	...Array.map(
		[
			'POST /api/capture',
			'POST /api/files/:id',
			'GET /api/images/:id/:revision',
			'GET /api/notes/:id/pictures/:position'
		],
		surface => ({app: 'stash', callers: ['member'] as const, fixture: Option.none(), surface: `http ${surface}`})
	),
	...Array.map(['notes.events', 'notes.search', 'notes.capture', 'notes.retry', 'pages.feed', 'pages.page'], name => ({
		app: 'stash',
		callers: ['member'] as const,
		fixture: Option.none(),
		surface: `rpc ${name}`
	})),
	...Array.map(['search_notes', 'read_note', 'read_url', 'read_page'], name => ({
		app: 'stash',
		callers: ['member'] as const,
		fixture: Option.none(),
		surface: `tool ${name}`
	})),
	{app: 'trips', callers: ['member'], fixture: Option.none(), surface: 'http POST /share'},
	...Array.map(['flights.events', 'flights.save', 'flights.remove', 'travel.set', 'push.register'], name => ({
		app: 'trips',
		callers: ['member'] as const,
		fixture: Option.none(),
		surface: `rpc ${name}`
	}))
]

export function accessOf(app: string, surface: string, identity: Identity) {
	return Array.findFirst(
		publicAccess,
		entry =>
			(entry.app === '*' || entry.app === app) && entry.surface === surface && Array.contains(entry.callers, identity)
	)
}
