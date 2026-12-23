import {Array, Context, Effect, Function, Layer, Predicate, String, Tracer} from 'effect'

import {Headers} from 'effect/http'

import {CLIENT_HEADER} from '#shared/auth.ts'

// What Effect's server and MCP spans say of the caller, and what the link they came by carries, such as a click id.
const CALLER = ['client.address', 'mcp.session.id', 'url.query', 'user_agent.original']

// Whether strangers open this app. What it records then says what happened, never who asked: routes, durations, results and errors, without an address, a browser, a referrer, a cookie or a session.
export const Strangers = Context.Reference<boolean>('@deslop/runtime/server/strangers/Strangers', {
	defaultValue: Function.constFalse
})

// Spans leave the caller out, and a request printed in a log line or an error hides the headers that name them.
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
						record(key, key === 'url.full' && Predicate.isString(value) ? String.split(value, '?')[0] : value)
					}
					return span
				}
			})
		)
	)
)
