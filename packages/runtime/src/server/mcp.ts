import type {FileSystem, Path} from 'effect'
import {Array, Context, Effect, Layer, MutableHashMap, Option, Record, Schema, Struct, flow, pipe} from 'effect'

import {McpProtocol, McpSchema, McpServer} from 'effect/ai'
import type {Tool, Toolkit} from 'effect/ai'
import {HttpBody, HttpRouter, HttpServerRequest, HttpServerResponse} from 'effect/http'

import {HttpAuth} from '#server/auth.ts'
import {untilStop} from '#server/held-open.ts'
import {McpFragment, VIEW_META, ViewOf, ViewTitle, viewPage, viewStyles} from '#server/mcp-app.ts'
import {Origins} from '#server/origins.ts'
import {appName, packageMetadata} from '#server/package.ts'
import {keepHandshake} from '#server/rounds.ts'
import {AppRouter} from '#server/router.ts'
import {MCP_PATH} from '#shared/schema.ts'
import {answered, answersHere} from '#shared/spans.ts'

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

// Keep TextContent alongside structuredContent so MCP clients that read only content[] still receive results. A viewed tool brings the page its picture is drawn in, and each of its results the picture. Arguments a tool cannot read are the caller's mistake.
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
		const drawings = MutableHashMap.empty<string, Parameters<typeof registry.addTool>[0]['handle']>()
		return McpServer.McpServer.of({
			...registry,
			addTool: Effect.fnUntraced(function* (options) {
				if (options.tool.outputSchema?.['type'] !== 'object') {
					return yield* Effect.die(`Own MCP tool ${options.tool.name} must declare an object success schema`)
				}
				const drawsFor = Context.getOption(options.annotations, ViewOf)
				if (Option.isSome(drawsFor)) {
					MutableHashMap.set(drawings, drawsFor.value, options.handle)
					return
				}
				yield* registry.addTool({
					...options,
					handle: flow(
						options.handle,
						Effect.flatMap(
							Effect.fnUntraced(function* (result) {
								const draw = MutableHashMap.get(drawings, options.tool.name)
								if (!Schema.is(McpSchema.CallToolResult)(result) || result.isError === true || Option.isNone(draw)) {
									return result
								}
								const answer = yield* draw.value({result: result.structuredContent})
								const drawn = pipe(answer, Schema.decodeUnknownOption(Schema.Struct({structuredContent: McpFragment})))
								// The model keeps its answer, and the card says its picture failed.
								if (Option.isNone(drawn)) {
									yield* Effect.logError(`The picture of ${options.tool.name} failed`, answer)
									return result
								}
								return McpSchema.CallToolResult.make({
									...Struct.pick(result, ['content', 'isError', 'structuredContent']),
									_meta: {[VIEW_META]: drawn.value.structuredContent.html}
								})
							})
						),
						Effect.tapError(error =>
							Schema.is(McpSchema.InvalidParams)(error) ? answersHere(answered(error)) : Effect.void
						)
					)
				})
				const title = Context.getOption(options.annotations, ViewTitle)
				if (Option.isSome(title)) {
					yield* viewPage(options.tool.name, title.value, yield* styles).pipe(
						Layer.build,
						Effect.scoped,
						Effect.provideService(McpServer.McpServer, registry)
					)
				}
				// Nobody is connected yet to hear that the list changed.
			}, Effect.withTracerEnabled(false))
		})
	})
)

// The server ends a call with an error of its own, whatever its tool failed with, so the call takes over whether that was an answer.
export function layerJudged<Tools extends Record<string, Tool.Any>, A, E, R>(
	toolkit: Toolkit.Toolkit<Tools>,
	handlers: Layer.Layer<A, E, R>
) {
	return Layer.flatMap(handlers, built =>
		Layer.succeedContext(
			Array.reduce(Record.values(toolkit.tools), built, (context, tool) => {
				const found = Context.getUnsafe(context, Context.Service<A, Tool.Handler<string>>(tool.id))
				return Context.add(context, Context.Service<A, Tool.Handler<string>>(tool.id), {
					...found,
					handler: flow(found.handler, Effect.tapError(answersHere))
				})
			})
		)
	)
}

// Codex speaks MCP's stateless 2026-07-28 revision; Claude still opens a session, which it ends with DELETE. Every tool is a member's: callers are named as on every route, by tailnet or Gateway's cookie.
export function layerMcp<Tools extends Record<string, Tool.Any>, A, E, R>(options: {
	handlers: Layer.Layer<A, E, R>
	instructions: string
	toolkit: Toolkit.Toolkit<Tools>
}) {
	return Layer.unwrap(
		Effect.gen(function* () {
			const metadata = yield* packageMetadata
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
					registrations: McpServer.toolkit(options.toolkit).pipe(
						Layer.provide(layerJudged(options.toolkit, options.handlers)),
						Layer.provide(layerStructuredTools)
					),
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
