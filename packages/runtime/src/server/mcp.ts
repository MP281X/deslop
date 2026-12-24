import {Effect, Layer, Option, Schema} from 'effect'

import {McpServer} from 'effect/ai'
import {HttpBody, HttpRouter, HttpServerRequest, HttpServerResponse} from 'effect/http'

import {untilStop} from '#server/held-open.ts'

// Mark the HTTP owner, not just the protocol child: its lifetime includes the open subscription.
export const McpStream = HttpRouter.middleware()(app =>
	Effect.gen(function* () {
		if (
			(yield* HttpServerRequest.HttpServerRequest).method === 'POST' &&
			Option.isSome(
				yield* Effect.option(
					HttpServerRequest.schemaBodyJson(Schema.Struct({method: Schema.Literal('subscriptions/listen')}))
				)
			)
		) {
			yield* Effect.annotateCurrentSpan('rpc.stream', true)
			const response = yield* app
			if (!(response.body instanceof HttpBody.Stream)) return response
			return HttpServerResponse.setBody(
				response,
				HttpBody.stream(untilStop(response.body.stream), response.body.contentType)
			)
		}
		return yield* app
	})
)

// Keep TextContent alongside structuredContent so MCP clients that read only content[] still receive results.
export const layerStructuredTools = Layer.effect(
	McpServer.McpServer,
	Effect.gen(function* () {
		const registry = yield* McpServer.McpServer
		return McpServer.McpServer.of({
			...registry,
			addTool: Effect.fnUntraced(function* (options) {
				if (options.tool.outputSchema?.['type'] !== 'object') {
					return yield* Effect.die(`Own MCP tool ${options.tool.name} must declare an object success schema`)
				}
				yield* registry.addTool(options)
			})
		})
	})
)
