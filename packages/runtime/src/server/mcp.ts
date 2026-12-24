import type {FileSystem, Path} from 'effect'
import {Array, Context, Effect, Layer, Option, Schema, Struct, pipe} from 'effect'

import {McpProtocol, McpSchema, McpServer} from 'effect/ai'
import {HttpBody, HttpRouter, HttpServerRequest, HttpServerResponse} from 'effect/http'

import {HttpAuth} from '#server/auth.ts'
import {untilStop} from '#server/held-open.ts'
import {ViewTitle, viewPage, viewStyles} from '#server/mcp-app.ts'
import {Origins} from '#server/origins.ts'
import {appName, packageMetadata} from '#server/package.ts'
import {keepHandshake} from '#server/rounds.ts'
import {AppRouter} from '#server/router.ts'
import {MCP_PATH} from '#shared/schema.ts'

// Mark the HTTP owner, not just the protocol child: its lifetime includes the open subscription. Read after the sign-in check, so a stranger's message never is.
const McpStream = HttpRouter.middleware()(app =>
	Effect.gen(function* () {
		const asked = yield* (yield* HttpServerRequest.HttpServerRequest).method === 'POST'
			? Effect.option(HttpServerRequest.schemaBodyJson(Schema.Struct({method: Schema.String})))
			: Effect.succeedNone
		if (Option.exists(asked, call => Array.contains(['prompts/get', 'resources/read', 'tools/call'], call.method))) {
			yield* keepHandshake
		}
		if (Option.exists(asked, call => call.method === 'subscriptions/listen')) {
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

// Keep TextContent alongside structuredContent so MCP clients that read only content[] still receive results. A viewed tool brings the page its picture is drawn in.
export const layerStructuredTools = Layer.effect(
	McpServer.McpServer,
	Effect.gen(function* () {
		const registry = yield* McpServer.McpServer
		// Read by the first viewed tool: a server of plain tools ships no styles.
		const styles = yield* pipe(
			viewStyles,
			Effect.provideContext(yield* Effect.context<FileSystem.FileSystem | Path.Path>()),
			// oxlint-disable-next-line @deslop/lint/recover-named-failures -- addTool has no error channel, and a view without its own build's styles stops the start.
			Effect.orDie,
			Effect.cached
		)
		return McpServer.McpServer.of({
			...registry,
			addTool: Effect.fnUntraced(function* (options) {
				if (options.tool.outputSchema?.['type'] !== 'object') {
					return yield* Effect.die(`Own MCP tool ${options.tool.name} must declare an object success schema`)
				}
				yield* registry.addTool(options)
				const title = Context.getOption(options.annotations, ViewTitle)
				if (Option.isSome(title)) {
					yield* Effect.provideService(
						viewPage(options.tool.name, title.value, yield* styles),
						McpServer.McpServer,
						registry
					)
				}
			})
		})
	})
)

// Codex speaks MCP's stateless 2026-07-28 revision; Claude still opens a session, which it ends with DELETE. Every tool is a member's: callers are named as on every route, by tailnet or Gateway's cookie.
export function layerMcp<E, R>(options: {instructions: string; registrations: Layer.Layer<never, E, R>}) {
	return Layer.unwrap(
		Effect.gen(function* () {
			const metadata = yield* packageMetadata
			;(yield* AppRouter).named([{method: '*', path: MCP_PATH}])
			const icons = [McpSchema.Icon.make({src: new URL('/icon', (yield* Origins).app).href})]
			const name = yield* appName
			return Layer.provide(
				McpServer.layerHttp({
					allowSessionTermination: true,
					icons,
					instructions: options.instructions,
					name,
					path: MCP_PATH,
					protocols: [McpProtocol.v2026_07_28, McpProtocol.v2025_11_25, McpProtocol.v2025_06_18],
					registrations: Layer.provide(options.registrations, layerStructuredTools),
					version: metadata.version
				}),
				Layer.mergeAll(
					HttpAuth.layer,
					McpStream.layer,
					Layer.effect(HttpRouter.HttpRouter, Effect.map(AppRouter, Struct.get('router')))
				)
			)
		})
	)
}
