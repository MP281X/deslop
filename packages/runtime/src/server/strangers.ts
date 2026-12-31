import {Array, Cause, Context, Effect, Exit, Function, Layer, Predicate, Schema} from 'effect'
import type {Tracer} from 'effect'

import {Headers, HttpServerError, UrlParams} from 'effect/http'

import {CLIENT_HEADER, CONNECTION_HEADER, PORT_HEADER, STATED_PORT_HEADER} from '#shared/auth.ts'
import type {Access} from '#shared/auth.ts'
import {layerSpans} from '#shared/spans.ts'

// What Effect's server and MCP spans say of the caller, and what they typed or followed, which may carry a click id.
const CALLER = ['client.address', 'mcp.session.id', 'url.full', 'url.path', 'url.query', 'user_agent.original']

// Whom this app opens to. What one records that others than the admin open says what happened, never who asked: routes, durations, results and errors, without an address, a browser, a referrer, a cookie or a session.
export const OpenTo = Context.Reference<Access>('@deslop/runtime/server/strangers/OpenTo', {
	defaultValue: Function.constant('admin')
})

// Why a request failed, never what was asked.
class RequestError extends Schema.TaggedError<RequestError, {readonly brand: unique symbol}>()('RequestError', {
	message: Schema.String
}) {}

// The server's own errors print the address as typed, so they name the route instead. An app's own errors stay whole.
function hideAddress<Failure>(reason: Cause.Reason<Failure>, route: string) {
	if (Cause.isInterruptReason(reason)) return reason
	const failure = Cause.isFailReason(reason) ? reason.error : reason.defect
	if (!HttpServerError.isHttpServerError(failure)) return reason
	const status = Predicate.isUndefined(failure.response) ? '' : `${failure.response.status} `
	return Cause.makeFailReason(RequestError.make({message: `${failure.reason._tag} (${status}${route})`}))
}

// Keep only the attributes and failure details this audience may see. The route may arrive just before the span ends.
export function layerRedacted(
	scope: {readonly serverOnly: boolean},
	keep: Predicate.Predicate<string>,
	hide: (reason: Cause.Reason<unknown>, span: Tracer.Span) => Cause.Reason<unknown>
) {
	return layerSpans(make => options => {
		const span = make(options)
		if (scope.serverOnly && options.kind !== 'server') return span
		const record = span.attribute.bind(span)
		span.attribute = (key, value) => {
			if (keep(key)) record(key, value)
		}
		const end = span.end.bind(span)
		span.end = (endTime, exit) => {
			if (Exit.isSuccess(exit)) return end(endTime, exit)
			end(endTime, Exit.failCause(Cause.fromReasons(Array.map(exit.cause.reasons, reason => hide(reason, span)))))
		}
		return span
	})
}

// Spans leave the caller out, and a request printed in a log line or an error hides the headers that name them and every value in its query, one this server passes on to Gateway included.
export const layerWithoutCallers = Layer.mergeAll(
	Layer.effect(
		Headers.CurrentRedactedNames,
		Effect.map(Headers.CurrentRedactedNames, names => [
			...names,
			CLIENT_HEADER,
			PORT_HEADER,
			STATED_PORT_HEADER,
			CONNECTION_HEADER,
			'referer',
			'user-agent',
			/^(?:cf-connecting-ip|forwarded|sec-ch-.+|tailscale-.+|true-client-ip|x-forwarded-.+|x-real-ip)$/u
		])
	),
	Layer.succeed(UrlParams.CurrentRedactedNames, [/^/u]),
	// What the app itself asks of another service names no visitor.
	layerRedacted(
		{serverOnly: true},
		key => !Array.contains(CALLER, key),
		(reason, span) => {
			const route = span.attributes.get('http.route')
			return hideAddress(reason, Predicate.isString(route) ? route : span.name)
		}
	)
)
