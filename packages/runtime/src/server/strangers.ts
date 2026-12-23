import {Array, Context, Effect, Function, Layer, String, Tracer, pipe} from 'effect'

import {Headers, UrlParams} from 'effect/http'

import {CLIENT_HEADER} from '#shared/auth.ts'

// What Effect's server and MCP spans say of the caller, and the link they came by, which may carry a click id.
const CALLER = ['client.address', 'mcp.session.id', 'url.full', 'url.query', 'user_agent.original']

// Whether strangers open this app. What it records then says what happened, never who asked: routes, durations, results and errors, without an address, a browser, a referrer, a cookie or a session.
export const Strangers = Context.Reference<boolean>('@deslop/runtime/server/strangers/Strangers', {
	defaultValue: Function.constFalse
})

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
					return span
				}
			})
		)
	)
)
