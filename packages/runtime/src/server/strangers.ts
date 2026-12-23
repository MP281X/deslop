import {Array, Cause, Context, Effect, Exit, Function, Layer, Predicate, Schema, String, Tracer, pipe} from 'effect'

import {Headers, HttpServerError, UrlParams} from 'effect/http'

import {CLIENT_HEADER} from '#shared/auth.ts'

// What Effect's server and MCP spans say of the caller, and the link they came by, which may carry a click id.
const CALLER = ['client.address', 'mcp.session.id', 'url.full', 'url.query', 'user_agent.original']

// Whether strangers open this app. What it records then says what happened, never who asked: routes, durations, results and errors, without an address, a browser, a referrer, a cookie or a session.
export const Strangers = Context.Reference<boolean>('@deslop/runtime/server/strangers/Strangers', {
	defaultValue: Function.constFalse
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

// Spans leave the caller out, and a request printed in a log line or an error hides the headers that name them and every value in its query, one this server passes on to Gateway included.
export const layerWithoutCallers = Layer.mergeAll(
	Layer.effect(
		Headers.CurrentRedactedNames,
		Effect.map(Headers.CurrentRedactedNames, names => [
			...names,
			CLIENT_HEADER,
			'referer',
			'user-agent',
			/^(?:cf-connecting-ip|forwarded|sec-ch-.+|tailscale-.+|true-client-ip|x-forwarded-.+|x-real-ip)$/u
		])
	),
	Layer.succeed(UrlParams.CurrentRedactedNames, [/^/u]),
	Layer.effect(
		Tracer.Tracer,
		Effect.map(Effect.tracer, inner =>
			Tracer.make({
				context: inner.context,
				span: options => {
					const span = inner.span(options)
					// What the app itself asks of another service names no visitor.
					if (options.kind !== 'server') return span
					const record = span.attribute.bind(span)
					span.attribute = (key, value) => {
						if (Array.contains(CALLER, key)) return
						// Only a path the app serves by name; any other is what the visitor typed or followed.
						if (
							key === 'url.path' &&
							!Array.contains(['/', ...pipe(options.name, String.split(' '), Array.drop(1))], value)
						) {
							return
						}
						record(key, value)
					}
					const end = span.end.bind(span)
					span.end = (endTime, exit) => {
						end(
							endTime,
							Exit.isSuccess(exit)
								? exit
								: Exit.failCause(
										Cause.fromReasons(Array.map(exit.cause.reasons, reason => hideAddress(reason, options.name)))
									)
						)
					}
					return span
				}
			})
		)
	)
)
