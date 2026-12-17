import {Array, Option, Predicate} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'

import {propertyKey, resolveBinding} from '#lib/ast.ts'
import {isImportBinding} from '#lib/imports.ts'

// What an MCP view may not bring of its own: the page's script and stylesheet belong to the runtime.
const OWN = ['script', 'style']

export const mcpViewPrimitives = defineRule({
	create: context => ({
		CallExpression: node => {
			const options = node.arguments[0]
			if (
				node.callee.type !== 'Identifier' ||
				Predicate.isUndefined(options) ||
				!isImportBinding({
					context,
					importedName: 'layerMcpView',
					node: node.callee,
					source: '@deslop/runtime/server/mcp-app'
				})
			) {
				return
			}
			const view = resolveBinding(context, options)
			if (view.type !== 'ObjectExpression') return
			for (const property of view.properties) {
				if (Option.exists(propertyKey(property), key => Array.contains(OWN, key))) {
					context.report({
						message:
							"Draw the view through its tool's `<tool>_view` (resultView, renderMcp and @deslop/components/web primitives): an MCP view has no script or stylesheet of its own.",
						node: property
					})
				}
			}
		}
	}),
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'apps/gateway/src/keys/mcp-app.ts': `import {layerMcpView} from '@deslop/runtime/server/mcp-app'
export const keysResource = layerMcpView({name: 'AI keys', tool: 'list_ai_keys', uri: 'ui://gateway/ai-keys'})`,
						'mcp-app.d.ts': `declare module '@deslop/runtime/server/mcp-app' {
	export function layerMcpView(options: object): object
}`
					},
					{
						'apps/stash/src/notes/mcp-app.ts': `declare function layerMcpView(options: object): object
export const notesResource = layerMcpView({name: 'Notes', script: 'render()', tool: 'search_notes', uri: 'ui://stash/notes'})`
					}
				],
				rejected: [
					{
						'apps/gateway/src/keys/mcp-app.ts': `import {layerMcpView} from '@deslop/runtime/server/mcp-app'
export const keysResource = layerMcpView({name: 'AI keys', script: 'function render(result) { return result }', tool: 'list_ai_keys', uri: 'ui://gateway/ai-keys'})`,
						'mcp-app.d.ts': `declare module '@deslop/runtime/server/mcp-app' {
	export function layerMcpView(options: object): object
}`
					},
					{
						'apps/gateway/src/keys/mcp-app.ts': `import {layerMcpView} from '@deslop/runtime/server/mcp-app'
const view = {name: 'AI keys', style: '#out .ai-key{min-height:32px}', tool: 'list_ai_keys', uri: 'ui://gateway/ai-keys'}
export const keysResource = layerMcpView(view)`,
						'mcp-app.d.ts': `declare module '@deslop/runtime/server/mcp-app' {
	export function layerMcpView(options: object): object
}`
					}
				]
			}
		},
		type: 'problem'
	}
})
