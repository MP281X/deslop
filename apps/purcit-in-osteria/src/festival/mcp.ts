import {Effect, Layer} from 'effect'

import {McpServer, Tool, Toolkit} from 'effect/ai'

import {layerMcp} from '@deslop/runtime/server/http'
import {McpFragment, appOnly, appView, layerMcpView, renderMcp} from '@deslop/runtime/server/mcp-app'

import {Festival} from './shared.ts'
import {directions} from './view.ts'

const URI = 'ui://purcit-in-osteria/festa'
const tools = Toolkit.make(
	Tool.make('show_festival', {
		description: 'Show the Martignacco festival and the links to its town map and Facebook page.',
		parameters: Tool.EmptyParams,
		success: Festival
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appView(URI)),
	Tool.make('festival_links', {
		description: 'Render the festival links.',
		parameters: Tool.EmptyParams,
		success: McpFragment
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appOnly(URI))
)
const handlers = tools.toLayer(
	Effect.succeed(
		tools.of({
			festival_links: () =>
				renderMcp(h =>
					h.div
						.attr('lang', 'it')
						.children(
							h.h1.attr('lang', 'fur').children(Festival.current.name),
							h.p.children(`${Festival.current.occasion} · ${Festival.current.town}`),
							directions(h, Festival.current)
						)
				),
			show_festival: () => Effect.succeed(Festival.current)
		})
	)
)

export const festivalMcp = layerMcp({
	instructions: 'Use show_festival for public information about El Purcît in Ostarie.',
	registrations: McpServer.toolkit(tools).pipe(
		Layer.provide(handlers),
		Layer.merge(
			layerMcpView({
				name: Festival.current.name,
				read: 'festival_links',
				script: `out.addEventListener('click', event => {
			const link = event.target.closest('a[href]')
			if (!link) return
			event.preventDefault()
			app.open(link.href).catch(error => failed(error.message))
		})`,
				style: 'nav{display:flex;flex-wrap:wrap;gap:0 24px}nav a{display:flex;align-items:center;min-height:48px}',
				tool: 'show_festival',
				uri: URI
			})
		)
	)
})
