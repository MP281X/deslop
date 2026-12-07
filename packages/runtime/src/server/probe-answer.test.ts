import {assert, it} from '@effect/vitest'

import {Cause, Effect, Option, Schema} from 'effect'

import {accessOf} from './probe-access.ts'
import {
	MCP_REQUEST_ID,
	ProbeError,
	checkAnswer,
	httpOutcome,
	rpcFailureCodec,
	rpcOutcome,
	toolOutcome,
	toolsListed
} from './probe-answer.ts'

import {AuthError} from '#shared/auth.ts'
import {RUNTIME_PATH} from '#shared/schema.ts'

function domainFailure(input: unknown) {
	return Effect.flatMap(
		Schema.decodeUnknownEffect(rpcFailureCodec(Schema.Struct({id: Schema.String})))(input),
		Effect.fail
	)
}

function authFailure(error: AuthError) {
	return Effect.flatMap(
		Schema.decodeEffect(rpcFailureCodec(AuthError))(Schema.encodeSync(AuthError)(error)),
		Effect.fail
	)
}

function signInReply(status: number, text: string) {
	return httpOutcome(
		'http://127.0.0.1',
		'auth',
		'GET',
		'/sign-in',
		Effect.succeed({location: Option.none(), status, text})
	)
}

function mcpRouteReply(method: string, status: number) {
	return httpOutcome(
		'http://127.0.0.1',
		'scope',
		method,
		'/mcp',
		Effect.succeed({location: Option.none(), status, text: ''})
	)
}

function runtimeReply(status: number, text: string) {
	return httpOutcome(
		'http://127.0.0.1',
		'portfolio',
		'GET',
		RUNTIME_PATH,
		Effect.succeed({location: Option.none(), status, text})
	)
}

function mcpReply(id: number, result: Schema.Json) {
	return Effect.succeed({
		status: 200,
		text: Schema.encodeSync(Schema.fromJsonString(Schema.Unknown))({id, jsonrpc: '2.0', result})
	})
}

function mcpToolReply(id: number, result: Schema.Json) {
	return toolOutcome('fixture', Schema.Struct({found: Schema.String}), mcpReply(id, result))
}

function mcpListReply(tool: Schema.Json) {
	return toolsListed(mcpReply(MCP_REQUEST_ID, {tools: [tool]}))
}

it.effect(
	'admits both a decoded success and a declared domain failure, but not a broken reply',
	Effect.fnUntraced(function* () {
		assert.strictEqual((yield* rpcOutcome(Schema.decodeEffect(Schema.String)('found'))).kind, 'domain answer')
		assert.strictEqual((yield* rpcOutcome(domainFailure({id: '1'}))).kind, 'domain answer')
		assert.strictEqual((yield* rpcOutcome(domainFailure({id: 1}))).kind, 'invalid response')
		assert.strictEqual((yield* rpcOutcome(Effect.die('broken handler'))).kind, 'invalid response')
	})
)

it.effect(
	'distinguishes an authorization refusal from Auth outage and an unavailable server',
	Effect.fnUntraced(function* () {
		assert.strictEqual(
			(yield* rpcOutcome(
				authFailure(AuthError.make({cause: Option.none(), error: Option.none(), message: 'Sign in first'}))
			)).kind,
			'auth rejection'
		)
		assert.strictEqual(
			(yield* rpcOutcome(
				authFailure(
					AuthError.make({cause: Option.none(), error: Option.some('temporarily_unavailable'), message: 'Auth is down'})
				)
			)).kind,
			'transport error'
		)
		assert.strictEqual((yield* rpcOutcome(Effect.fail(new Cause.TimeoutError()))).kind, 'transport error')
	})
)

it.effect(
	'matches the named fixture refusal, not an outage or a different auth rejection',
	Effect.fnUntraced(function* () {
		const entry = accessOf('auth', 'http GET /sign-in', 'member')
		yield* checkAnswer('fixture', entry, signInReply(403, 'Invalid return URL'))
		assert.instanceOf(yield* Effect.flip(checkAnswer('fixture', entry, signInReply(401, 'Sign in first'))), ProbeError)
		assert.instanceOf(
			yield* Effect.flip(checkAnswer('fixture', entry, signInReply(503, 'Auth unavailable'))),
			ProbeError
		)
	})
)

it.effect(
	'skips only the named unsupported caller without running the request',
	Effect.fnUntraced(function* () {
		const request = Effect.fail(ProbeError.make({message: 'should not run'}))
		yield* checkAnswer('fixture', accessOf('scope', 'http POST /auth/sign-out', 'member'), request)
		assert.instanceOf(yield* Effect.flip(checkAnswer('fixture', Option.none(), request)), ProbeError)
	})
)

it.effect(
	'uses the concrete HTTP method and fixture status, not any non-auth HTTP status',
	Effect.fnUntraced(function* () {
		yield* checkAnswer('fixture', accessOf('scope', 'http DELETE /mcp', 'member'), mcpRouteReply('DELETE', 400))
		assert.strictEqual((yield* mcpRouteReply('POST', 400)).kind, 'invalid response')
		assert.strictEqual((yield* mcpRouteReply('DELETE', 404)).kind, 'invalid response')
		assert.strictEqual((yield* mcpRouteReply('DELETE', 503)).kind, 'transport error')
	})
)

it.effect(
	'requires the declared HTTP success status and decoded answer',
	Effect.fnUntraced(function* () {
		const validConfig = '{"name":"portfolio","version":"0.1.0"}'
		yield* checkAnswer(
			'fixture',
			accessOf('portfolio', 'http GET /api/runtime', 'anonymous'),
			runtimeReply(200, validConfig)
		)
		assert.strictEqual((yield* runtimeReply(202, validConfig)).kind, 'invalid response')
		assert.strictEqual((yield* runtimeReply(200, 'broken non-JSON')).kind, 'invalid response')
		assert.strictEqual((yield* runtimeReply(200, '{"name":"portfolio","version":1}')).kind, 'invalid response')
		assert.strictEqual((yield* mcpRouteReply('DELETE', 200)).kind, 'invalid response')
	})
)

it.effect(
	'requires a tool definition with an object input schema in the catalogue',
	Effect.fnUntraced(function* () {
		const name = 'fixture'
		const answer = yield* mcpListReply({inputSchema: {type: 'object'}, name})
		assert.strictEqual(answer.tools[0]?.name, name)
		assert.strictEqual((yield* Effect.flip(mcpListReply({name})))._tag, 'SchemaError')
		assert.strictEqual((yield* Effect.flip(mcpListReply({inputSchema: {type: 'string'}, name})))._tag, 'SchemaError')
	})
)

it.effect(
	'requires an MCP result for this request with valid output, not merely HTTP 200',
	Effect.fnUntraced(function* () {
		const success = {content: [], resultType: 'complete', structuredContent: {found: 'answer'}}
		assert.strictEqual((yield* mcpToolReply(1, success)).kind, 'domain answer')
		assert.strictEqual((yield* mcpToolReply(2, success)).kind, 'invalid response')
		assert.strictEqual((yield* mcpToolReply(1, {...success, structuredContent: {found: 3}})).kind, 'invalid response')
		assert.strictEqual(
			(yield* mcpToolReply(1, {
				content: [{text: 'Tool execution failed due to an internal server error.', type: 'text'}],
				isError: true,
				resultType: 'complete'
			})).kind,
			'invalid response'
		)
	})
)
