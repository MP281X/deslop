import {
	Arbitrary,
	Clock,
	Effect,
	Inspectable,
	Layer,
	Option,
	Predicate,
	Record,
	Schema,
	String,
	Array,
	Function,
	pipe
} from 'effect'

import {HttpClient, HttpClientRequest} from 'effect/http'

import {MCP_REQUEST_ID, fail} from './probe-answer.ts'

import {Auth} from '#server/auth.ts'
import {AuthError, UserId} from '#shared/auth.ts'

// These fixtures need realistic inputs rather than small arbitrary strings, cursor values, or text filters.
const TRACE_ID = '1234567890abcdef1234567890abcdef'
const FIXED_INPUTS: Record<string, unknown> = {
	'deploy push.register': {bundle: 'xyz.mp281x.deploy', token: '00000000000000000000000000000000'},
	'gateway connections.add': {url: 'https://example.com/mcp'},
	'gateway list_mcp_connections': {},
	'opm push.register': {bundle: 'xyz.mp281x.opm.dev', kind: 'start', token: '00000000000000000000000000000000'},
	'scope read_trace': {id: TRACE_ID},
	'scope search_traces': {},
	'trips push.register': {
		bundle: 'xyz.mp281x.trips.dev',
		kind: 'alert',
		phone: 'probe',
		token: '00000000000000000000000000000000'
	}
}

export const sample = Effect.fn('Probe.sample')((schema: Schema.Top, name: string) =>
	Effect.mapError(
		Effect.gen(function* () {
			const input = yield* pipe(
				FIXED_INPUTS,
				Record.get(name),
				Option.match({
					onNone: () =>
						Effect.flatMap(
							Arbitrary.sampleEffect(Arbitrary.schema(Schema.toEncoded(schema)), {count: 1, seed: 1, size: 2}),
							values => Effect.fromOption(Array.head(values))
						),
					onSome: Effect.succeed
				})
			)
			return yield* Schema.decodeUnknownEffect(Schema.toEncoded(schema))(input)
		}),
		error =>
			fail(
				`${name}: unsupported fixture: cannot generate a contract-valid input: ${Inspectable.toStringUnknown(error)}`
			)
	)
)

export const traceExport = Effect.gen(function* () {
	const now = yield* Clock.currentTimeNanos
	return {
		resourceSpans: [
			{
				resource: {attributes: [{key: 'service.name', value: {stringValue: '@deslop/scope-server'}}]},
				scopeSpans: [
					{
						spans: [
							{
								endTimeUnixNano: `${now}`,
								name: 'Authorization probe',
								spanId: '1111111111111111',
								startTimeUnixNano: `${now - 1_000_000n}`,
								traceId: TRACE_ID
							}
						]
					}
				]
			}
		]
	}
})

export const mcpRequest = Effect.fn('Probe.mcpRequest')(
	(origin: string, caller: string, method: string, params: Record<string, unknown>) =>
		pipe(
			HttpClientRequest.post(`${origin}/mcp`),
			HttpClientRequest.setHeaders({
				accept: 'application/json, text/event-stream',
				'mcp-method': method,
				'mcp-name': pipe(
					params['name'],
					Option.liftPredicate(Predicate.isString),
					Option.getOrElse(Function.constant(''))
				),
				'mcp-protocol-version': '2026-07-28',
				'x-probe-caller': caller
			}),
			HttpClientRequest.bodyJson({
				id: MCP_REQUEST_ID,
				jsonrpc: '2.0',
				method,
				params: {
					...params,
					_meta: {
						'io.modelcontextprotocol/clientCapabilities': {},
						'io.modelcontextprotocol/protocolVersion': '2026-07-28'
					}
				}
			}),
			Effect.flatMap(HttpClient.execute),
			Effect.flatMap(response => Effect.map(response.text, text => ({status: response.status, text})))
		)
)

export const fixtureAuth = Layer.succeedContext(
	Auth.makeContext(headers => {
		const caller = headers['x-probe-caller']
		if (caller === 'admin' || caller === 'member') {
			return Effect.succeed({
				admin: caller === 'admin',
				id: UserId.make(`github:${caller === 'admin' ? 1 : 2}`),
				name: caller,
				signOut: false
			})
		}
		return Effect.fail(AuthError.make({cause: Option.none(), error: Option.none(), message: 'Sign in first'}))
	})
)

export function names(items: readonly {readonly name: string}[]) {
	return pipe(
		items,
		Array.map(tool => tool.name),
		Array.sort(String.Order)
	)
}
