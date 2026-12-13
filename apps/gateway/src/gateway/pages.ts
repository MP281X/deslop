import {Array, Option, Schema, String, Struct, pipe} from 'effect'

import {McpSchema} from 'effect/ai'

import type {RemoteTool} from './contract.ts'

import type {ConnectionAccess} from '#connections/contract.ts'

export const MCP_APP_MIME = 'text/html;profile=mcp-app'

export type AppPage = {gateway: string; upstream: string}

// The Gateway's own pages, which a server registered under this id would otherwise replace and so reach the Gateway's own tools.
export const GATEWAY_PAGE_ID = 'gateway'

export type AppMeta = typeof AppMeta.Type
export const AppMeta = Schema.StructWithRest(
	Schema.Struct({
		ui: Schema.StructWithRest(Schema.Struct({resourceUri: Schema.String.check(Schema.isPattern(/^ui:\/\//u))}), [
			Schema.Record(Schema.String, Schema.Unknown)
		])
	}),
	[Schema.Record(Schema.String, Schema.Unknown)]
)

// The page a tool names for its MCP App, and the tool with that name moved under its server. Only Deslop's own servers keep a page, and none under the Gateway's own id: one page can call every tool behind the Gateway.
export function withAppPage(server: Omit<ConnectionAccess, 'status'>, tool: RemoteTool) {
	return Option.match(Schema.decodeUnknownOption(AppMeta)(tool._meta), {
		onNone: () => ({page: Option.none<AppPage>(), tool}),
		onSome: meta => {
			if (server.mode !== 'deslop' || server.id === GATEWAY_PAGE_ID) {
				return {
					page: Option.none<AppPage>(),
					tool: {...tool, _meta: {...meta, ui: Struct.omit(meta.ui, ['resourceUri'])}}
				}
			}
			// The page moves under its server's id, so two servers' pages never collide behind the one Gateway server.
			const gateway = `ui://${server.id}/${String.slice(meta.ui.resourceUri, 'ui://'.length)}`
			return {
				page: Option.some({gateway, upstream: meta.ui.resourceUri}),
				tool: {...tool, _meta: {...meta, ui: {...meta.ui, resourceUri: gateway}}}
			}
		}
	})
}

// The upstream's page named by its Gateway address, since a host drops contents whose uri is not the one it asked for; none when the upstream sent no page at that uri.
export function pageUnder(result: McpSchema.ReadResourceResult, page: AppPage) {
	return pipe(
		result.contents,
		Array.findFirst(content => content.uri === page.upstream && content.mimeType === MCP_APP_MIME),
		Option.map(content =>
			McpSchema.ReadResourceResult.make({
				contents: [
					Schema.is(McpSchema.TextResourceContents)(content)
						? McpSchema.TextResourceContents.make(Struct.evolve(content, {uri: () => page.gateway}))
						: McpSchema.BlobResourceContents.make(Struct.evolve(content, {uri: () => page.gateway}))
				]
			})
		)
	)
}
