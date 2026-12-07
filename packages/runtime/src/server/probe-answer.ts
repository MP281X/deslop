import {
	Array,
	Cause,
	Console,
	Effect,
	Function,
	Inspectable,
	Option,
	Result,
	Schema,
	SchemaGetter,
	String,
	pipe
} from 'effect'

import {McpSchema} from 'effect/ai'
import {HttpClientError} from 'effect/http'
import {RpcClientError} from 'effect/rpc'

import {Fixture} from './probe-access.ts'
import type {Access} from './probe-access.ts'

import {AuthError} from '#shared/auth.ts'
import {IPHONE_UPDATE_PATH} from '#shared/iphone-update-path.ts'
import {ACCOUNT_PATH, Account, HttpUrl, MANIFEST_PATH, RUNTIME_PATH, RuntimeConfig} from '#shared/schema.ts'

// The declared error each tool gives the probe's placeholder input.
const TOOL_DOMAINS: Record<string, string> = {
	read_note: 'No note has this id; find its id with search_notes.',
	read_page: 'No tag has this name; search_notes lists the tags notes carry.',
	read_url: 'The link is not a web address.'
}

export type Kind = typeof Kind.Type
const Kind = Schema.Literals(['domain answer', 'auth rejection', 'transport error', 'invalid response'])

export type Answer = {readonly kind: Kind; readonly observed: string}

export class ProbeError extends Schema.TaggedError<ProbeError>()('ProbeError', {message: Schema.String}) {}

export function fail(message: string) {
	return ProbeError.make({message})
}

export const checkAnswer = Effect.fn('ProbeAnswer.checkAnswer')(function* <R>(
	label: string,
	entry: Option.Option<Access>,
	request: Effect.Effect<Answer, ProbeError, R>
) {
	const fixture = Option.flatMap(entry, access => access.fixture)
	const unsupported = Option.filter(fixture, Fixture.isAnyOf(['Unsupported']))
	if (Option.isSome(unsupported)) {
		return yield* Console.log(`SKIP ${label}: unsupported fixture: ${unsupported.value.reason}`)
	}
	const answer = yield* request
	const refusal = Option.filter(fixture, Fixture.isAnyOf(['Refusal']))
	if (Option.isSome(refusal)) {
		if (answer.kind !== 'auth rejection' || answer.observed !== refusal.value.observed) {
			return yield* fail(
				`${label}: expected fixture refusal (${refusal.value.observed}), got ${answer.kind}: ${answer.observed}`
			)
		}
		return yield* Console.log(`REFUSED ${label}: fixture refusal: ${refusal.value.reason}`)
	}
	const expected = Option.match(entry, {
		onNone: Function.constant('auth rejection'),
		onSome: Function.constant('domain answer')
	})
	if (answer.kind !== expected) {
		return yield* fail(`${label}: expected ${expected}, got ${answer.kind}: ${answer.observed}`)
	}
})

class RpcDomainError extends Schema.TaggedError<RpcDomainError>()('RpcDomainError', {message: Schema.String}) {}

// The marker can only be made by decoding a failure from the real RPC's wire schema.
export function rpcFailureCodec(error: Schema.Constraint) {
	return pipe(
		Schema.toEncoded(error),
		Schema.decodeTo(Schema.toType(Schema.Union([AuthError, RpcDomainError])), {
			decode: SchemaGetter.transform(decoded =>
				Option.match(Schema.decodeUnknownOption(AuthError)(decoded), {
					onNone: () => RpcDomainError.make({message: Inspectable.toStringUnknown(decoded)}),
					onSome: Function.identity<AuthError>
				})
			),
			encode: SchemaGetter.forbidden(Function.constant('Probe clients only decode RPC failures'))
		})
	)
}

function observe<E, R>(request: Effect.Effect<Answer, E, R>) {
	return request.pipe(
		Effect.timeout('30 seconds'),
		Effect.matchCauseEffect({
			onFailure: cause => {
				if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt
				const failed = Cause.findError(cause)
				if (cause.reasons.length !== 1 || Result.isFailure(failed)) {
					return Effect.succeed<Answer>({kind: 'invalid response', observed: String.slice(Cause.pretty(cause), 0, 500)})
				}
				if (Schema.is(ProbeError)(failed.success)) return Effect.fail(failed.success)
				const error: unknown = failed.success

				if (Schema.is(AuthError)(error)) {
					return Effect.succeed({
						kind: Option.contains(error.error, 'temporarily_unavailable') ? 'transport error' : 'auth rejection',
						observed: error.message
					} satisfies Answer)
				}
				if (Schema.is(RpcDomainError)(error)) {
					return Effect.succeed({kind: 'domain answer', observed: error.message} satisfies Answer)
				}
				if (Schema.is(RpcClientError.RpcClientError)(error)) {
					return Effect.succeed({
						kind: Schema.is(RpcClientError.RpcClientDefect)(error.reason) ? 'invalid response' : 'transport error',
						observed: error.message
					} satisfies Answer)
				}
				if (Cause.isNoSuchElementError(error)) {
					return Effect.succeed({
						kind: 'invalid response',
						observed: 'RPC stream ended before returning a value'
					} satisfies Answer)
				}
				if (Cause.isTimeoutError(error) || HttpClientError.isHttpClientError(error)) {
					return Effect.succeed({kind: 'transport error', observed: error.message} satisfies Answer)
				}
				return Effect.succeed({
					kind: 'invalid response',
					observed: String.slice(Inspectable.toStringUnknown(error), 0, 500)
				} satisfies Answer)
			},
			onSuccess: Effect.succeed
		})
	)
}

export function rpcOutcome<A, E, R>(request: Effect.Effect<A, E, R>) {
	return observe(Effect.as(request, {kind: 'domain answer', observed: 'decoded RPC result'}))
}

export type Reply = {readonly status: number; readonly text: string}
export type HttpReply = Reply & {readonly location: Option.Option<string>}

function httpStatus(reply: Reply) {
	if (reply.text === '') return `HTTP ${reply.status}`
	return `HTTP ${reply.status}: ${String.slice(reply.text, 0, 350)}`
}

// These statuses are answers to the exact fabricated requests, not a blanket 4xx pass.
const HTTP_DOMAINS: Record<string, number> = {
	'DELETE /mcp': 400,
	'GET /*': 404,
	'GET /api/rpc': 400,
	'GET /assets/*': 404,
	'GET /mcp': 405,
	'OPTIONS /mcp': 405,
	'PATCH /mcp': 405,
	'POST /mcp': 406,
	'PUT /mcp': 405,
	'gateway * /ai/*': 402,
	'stash GET /api/images/:id/:revision': 400,
	'stash GET /api/notes/:id/pictures/:position': 400,
	'stash POST /api/capture': 422,
	'stash POST /api/files/:id': 422,
	'trips POST /share': 415,
	[`GET ${IPHONE_UPDATE_PATH}/assets/:hash`]: 404,
	[`GET ${IPHONE_UPDATE_PATH}`]: 400
}

function replyWith<S extends Schema.Top>(status: number, text: S) {
	return Schema.Struct({status: Schema.Literal(status), text})
}

function okJson<S extends Schema.Top>(body: S) {
	return replyWith(200, Schema.fromJsonString(body))
}

const Icon = replyWith(200, Schema.String.check(Schema.isPattern(/^<svg\b[^>]*>.+<\/svg>\s*$/su)))
const Manifest = okJson(
	Schema.Struct({
		background_color: Schema.OptionFromOptionalKey(Schema.NonEmptyString),
		display: Schema.Literal('standalone'),
		icons: Schema.NonEmptyArray(
			Schema.Struct({purpose: Schema.NonEmptyString, src: Schema.NonEmptyString, type: Schema.NonEmptyString})
		),
		id: Schema.NonEmptyString,
		name: Schema.NonEmptyString,
		scope: Schema.NonEmptyString,
		short_name: Schema.NonEmptyString,
		start_url: Schema.NonEmptyString,
		theme_color: Schema.OptionFromOptionalKey(Schema.NonEmptyString)
	})
)
const ClientMetadata = okJson(
	Schema.Struct({
		client_id: HttpUrl,
		client_name: Schema.NonEmptyString,
		grant_types: Schema.NonEmptyArray(Schema.Literals(['authorization_code', 'refresh_token'])),
		redirect_uris: Schema.NonEmptyArray(HttpUrl),
		response_types: Schema.NonEmptyArray(Schema.Literal('code')),
		token_endpoint_auth_method: Schema.Literal('none')
	})
)
const AppSiteAssociation = okJson(
	Schema.Struct({webcredentials: Schema.Struct({apps: Schema.NonEmptyArray(Schema.NonEmptyString)})})
)
// Probe exports contain no rejected records, so OTLP's success is the empty JSON object.
const ExportAccepted = okJson(Schema.Record(Schema.String, Schema.Never))
// Portfolio's CV is its own public HTML document.
const Document = replyWith(200, Schema.String.check(Schema.isPattern(/^<!doctype html>/iu)))

// A 2xx proves admission only if it answers this fixture with its declared status and body.
const HTTP_SUCCESSES: Record<string, Schema.Codec<unknown, Reply, never, unknown>> = {
	[`GET ${ACCOUNT_PATH}`]: okJson(Account),
	[`GET ${MANIFEST_PATH}`]: Manifest,
	[`GET ${RUNTIME_PATH}`]: okJson(RuntimeConfig),
	'GET /.well-known/apple-app-site-association': AppSiteAssociation,
	'GET /cv': Document,
	'GET /favicon.ico': Icon,
	'GET /icon': Icon,
	'GET /oauth/client.json': ClientMetadata,
	'OPTIONS /v1/*': replyWith(204, Schema.Literal('')),
	'POST /v1/logs': ExportAccepted,
	'POST /v1/traces': ExportAccepted
}

function isAuthStatus(status: number) {
	return status === 401 || status === 403
}

export function httpOutcome<E, R>(
	canonical: string,
	app: string,
	method: string,
	path: string,
	request: Effect.Effect<HttpReply, E, R>
) {
	return observe(
		Effect.gen(function* () {
			const reply = yield* request
			const observed = httpStatus(reply)
			const redirect = Option.flatMap(reply.location, location =>
				Option.liftThrowable(() => new URL(location, canonical))()
			)
			if (
				isAuthStatus(reply.status) ||
				(reply.status === 302 &&
					Option.exists(redirect, url => url.origin === canonical && url.pathname === '/auth/sign-in'))
			) {
				return {kind: 'auth rejection', observed}
			}
			if (reply.status >= 500) return {kind: 'transport error', observed}
			const route = `${method} ${path}`
			if (reply.status >= 200 && reply.status < 300) {
				const success = HTTP_SUCCESSES[route]
				if (success === undefined) return {kind: 'invalid response', observed}
				yield* Schema.decodeEffect(success)(reply)
				return {kind: 'domain answer', observed}
			}
			if (
				(reply.status === 302 &&
					path === '/auth/sign-in' &&
					Option.exists(redirect, url => url.pathname === '/sign-in')) ||
				HTTP_DOMAINS[route] === reply.status ||
				HTTP_DOMAINS[`${app} ${route}`] === reply.status ||
				HTTP_DOMAINS[`${app} * ${path}`] === reply.status
			) {
				return {kind: 'domain answer', observed}
			}
			return {kind: 'invalid response', observed}
		})
	)
}

export const MCP_REQUEST_ID = 1

function mcpResult<S extends Schema.Top>(result: S) {
	return Schema.fromJsonString(
		Schema.Struct({
			error: Schema.OptionFromOptionalKey(Schema.Never),
			id: Schema.Literal(MCP_REQUEST_ID),
			jsonrpc: Schema.Literal('2.0'),
			result
		})
	)
}

const ToolList = mcpResult(McpSchema.ListToolsResult)
const ToolCall = mcpResult(Schema.Struct({...McpSchema.CallToolResult.fields, resultType: Schema.Literal('complete')}))

export const toolsListed = Effect.fn('ProbeAnswer.toolsListed')(function* <E, R>(request: Effect.Effect<Reply, E, R>) {
	const reply = yield* Effect.timeout(request, '30 seconds')
	if (reply.status !== 200) return yield* fail(`MCP tools/list: ${httpStatus(reply)}`)
	return (yield* Schema.decodeEffect(ToolList)(reply.text)).result
})

export function toolOutcome<E, R>(name: string, success: Schema.Top, request: Effect.Effect<Reply, E, R>) {
	return observe(
		Effect.flatMap(request, reply => {
			if (isAuthStatus(reply.status)) {
				return Effect.succeed<Answer>({kind: 'auth rejection', observed: httpStatus(reply)})
			}
			if (reply.status >= 500) return Effect.succeed<Answer>({kind: 'transport error', observed: httpStatus(reply)})
			if (reply.status !== 200) return Effect.succeed<Answer>({kind: 'invalid response', observed: httpStatus(reply)})
			return Effect.gen(function* () {
				const envelope = yield* Schema.decodeEffect(ToolCall)(reply.text)
				if (envelope.result.isError !== true) {
					yield* Schema.decodeUnknownEffect(Schema.toEncoded(Schema.toCodecJson(success)))(
						envelope.result.structuredContent
					)
					return {kind: 'domain answer', observed: 'decoded MCP result'} satisfies Answer
				}
				// Effect's error-mode tools expose declared error messages as text, not their failure schema.
				const content = Option.getOrUndefined(Array.head(envelope.result.content))
				if (envelope.result.content.length === 1 && content?.type === 'text') {
					if (String.startsWith(content.text, 'Only an admin')) {
						return {kind: 'auth rejection', observed: content.text} satisfies Answer
					}
					if (TOOL_DOMAINS[name] === content.text) {
						return {kind: 'domain answer', observed: content.text} satisfies Answer
					}
				}
				return {kind: 'invalid response', observed: httpStatus(reply)} satisfies Answer
			})
		})
	)
}
