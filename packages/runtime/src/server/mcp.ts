import {Array, Context, Effect, Layer, Option, Record, Ref, Schema, Struct, flow} from 'effect'

import {McpProtocol, McpSchema, McpServer} from 'effect/ai'
import type {Tool, Toolkit} from 'effect/ai'
import {HttpBody, HttpRouter, HttpServerRequest, HttpServerResponse} from 'effect/http'

import {httpAuth} from '#server/auth.ts'
import {heldOpen} from '#server/held-open.ts'
import {Picture, VIEW_META, ViewTitle, viewPage} from '#server/mcp-app.ts'
import {Origins} from '#server/origins.ts'
import {appName, packageMetadata} from '#server/package.ts'
import {AppRouter} from '#server/router.ts'
import {CurrentUser, noAccess} from '#shared/auth.ts'
import type {MemberAccess} from '#shared/auth.ts'
import {MCP_PATH} from '#shared/schema.ts'
import {answered, answersHere} from '#shared/spans.ts'

const refusedTool = McpSchema.CallToolResult.make({
	content: [McpSchema.TextContent.make({text: noAccess.message})],
	isError: true
})

function answerInvalidParams(error: McpSchema.InternalError | McpSchema.InvalidParams) {
	return Schema.is(McpSchema.InvalidParams)(error) ? answersHere(answered(error)) : Effect.void
}

// Mark the HTTP owner, not just the protocol child: its lifetime includes the open subscription. Read after the sign-in check, so a stranger's message never is.
const McpStream = HttpRouter.middleware()(app =>
	Effect.gen(function* () {
		const asked = yield* (yield* HttpServerRequest.HttpServerRequest).method === 'POST'
			? Effect.option(HttpServerRequest.schemaBodyJson(Schema.Struct({method: Schema.String})))
			: Effect.succeedNone
		if (Option.exists(asked, call => call.method === 'subscriptions/listen')) {
			const response = yield* app
			if (!(response.body instanceof HttpBody.Stream)) return response
			return HttpServerResponse.setBody(
				response,
				(yield* heldOpen(response.body.stream, {contentType: response.body.contentType})).body
			)
		}
		return yield* app
	})
)

// Who may call each tool; one left out is the admin's alone.
export type ToolAccess<Name extends string> = Readonly<Record<Name, MemberAccess>>

// Keep TextContent alongside structuredContent so MCP clients that read only content[] still receive results. A viewed tool brings the page its picture is drawn in, and each of its successful results the picture. Arguments a tool cannot read are the caller's mistake.
export function layerStructuredTools(access: Readonly<Record<string, MemberAccess>>) {
	return Layer.effect(
		McpServer.McpServer,
		Effect.gen(function* () {
			const registry = yield* McpServer.McpServer
			return McpServer.McpServer.of({
				...registry,
				addTool: Effect.fnUntraced(function* (options) {
					if (options.tool.outputSchema?.['type'] !== 'object') {
						return yield* Effect.die(`Own MCP tool ${options.tool.name} must declare an object success schema`)
					}
					const title = Context.getOption(options.annotations, ViewTitle)
					const answer = Effect.fnUntraced(function* (input: Parameters<typeof options.handle>[0]) {
						const picture = Option.isSome(title) ? Option.some(yield* Ref.make(Option.none<string>())) : Option.none()
						const result = yield* options
							.handle(input)
							.pipe(Effect.provideService(Picture, picture), Effect.tapError(answerInvalidParams))
						if (!Schema.is(McpSchema.CallToolResult)(result) || result.isError === true || Option.isNone(picture)) {
							return result
						}
						const html = yield* Ref.get(picture.value)
						if (Option.isNone(html)) return result
						return McpSchema.CallToolResult.make({
							...Struct.pick(result, ['content', 'isError', 'structuredContent']),
							_meta: {[VIEW_META]: html.value}
						})
					})
					yield* registry.addTool({
						...options,
						handle: Effect.fnUntraced(function* (input: Parameters<typeof options.handle>[0]) {
							const caller = Option.getOrUndefined(yield* Effect.serviceOption(CurrentUser))
							if (access[options.tool.name] !== 'user' && caller?.kind !== 'admin') return refusedTool
							return yield* answer(input)
						})
					})
					if (Option.isSome(title)) {
						yield* viewPage(options.tool.name, title.value).pipe(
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
}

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

// Codex speaks MCP's stateless 2026-07-28 revision; Claude still opens a session, which it ends with DELETE. No tool is a guest's: callers are named as on every route, by tailnet or Gateway's cookie.
export function layerMcp<Tools extends Record<string, Tool.Any>, A, E, R>(options: {
	access: ToolAccess<Extract<keyof Tools, string>>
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
						Layer.provide(layerStructuredTools(options.access))
					),
					version: metadata.version
				}),
				Layer.mergeAll(
					httpAuth(Array.contains(Record.values(options.access), 'user') ? 'user' : 'admin').layer,
					McpStream.layer,
					Layer.effect(HttpRouter.HttpRouter, Effect.map(AppRouter, Struct.get('router')))
				)
			)
		})
	)
}
