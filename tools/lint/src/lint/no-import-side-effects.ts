import {Array, Option, String} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {appSource} from '#lib/app-file.ts'
import {isFunction, matches, outermost, variableOf} from '#lib/ast.ts'
import {isTestFile, isTimerCall} from '#lib/test-api.ts'

const SOURCE = /\/(?:(?:packages|tools)\/[^/]+|tools\/create\/package\/template)\/src\//u
const CLI = /\/tools\/(?:build\/src\/(?:web|iphone)|create\/src\/(?:app|package)\.cli|lint\/src\/main\.cli)\.ts$/u

function reusable(context: Context) {
	if (isTestFile(context)) return false
	const app = appSource(context.filename)
	if (app !== undefined) return !Array.contains(['src/server.ts', 'src/web/main.ts', 'src/iphone/main.ts'], app)
	const file = String.replaceAll(context.filename, '\\', '/')
	return matches(SOURCE)(file) && !matches(CLI)(file)
}

// Static blocks and immediately invoked functions run with the module. Instance fields and callbacks run later.
function onImport(node: ESTree.Node): boolean {
	if (node.parent === null) return true
	if (node.parent.type === 'PropertyDefinition' && !node.parent.static && node.parent.value === node) return false
	if (node.type === 'FunctionExpression' && node.generator) return false
	if (isFunction(node) && !(node.parent.type === 'CallExpression' && node.parent.callee === node)) return false
	return onImport(node.parent)
}

// A discarded call has no purpose except its effect. For initializers, only flag APIs that start work immediately.
function discarded(node: ESTree.Node): boolean {
	const parent = outermost(node).parent
	if (parent?.type === 'ChainExpression' || (parent?.type === 'UnaryExpression' && parent.operator === 'void')) {
		return discarded(parent)
	}
	return parent?.type === 'ExpressionStatement'
}

export const noImportSideEffects = defineRule({
	create: context => {
		if (!reusable(context)) return {}
		function report(node: ESTree.Node) {
			if (onImport(node)) {
				context.report({
					message: 'Move this initialization into the entry point so importing the module runs no work.',
					node
				})
			}
		}
		function globalApi(node: ESTree.Expression | ESTree.Super, names: readonly string[]) {
			return (
				node.type === 'Identifier' &&
				Array.contains(names, node.name) &&
				!Option.exists(variableOf(context, node), variable => Array.isArrayNonEmpty(variable.defs))
			)
		}
		return {
			AssignmentExpression: report,
			CallExpression: node => {
				if (
					discarded(node) ||
					isTimerCall(context, node) ||
					globalApi(node.callee, ['addEventListener', 'fetch', 'requestAnimationFrame', 'requestIdleCallback'])
				) {
					report(node)
				}
			},
			ImportExpression: report,
			NewExpression: node => {
				if (globalApi(node.callee, ['BroadcastChannel', 'EventSource', 'SharedWorker', 'WebSocket', 'Worker'])) {
					report(node)
				}
			},
			UnaryExpression: node => {
				if (node.operator === 'delete') report(node)
			},
			UpdateExpression: report
		}
	},
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'apps/notes/src/notes/screen.ts': `import {Effect} from 'effect'
export const encoder = new TextEncoder()
export const openChannel = Effect.sync(() => new BroadcastChannel('notes'))`,
						'apps/notes/src/web/main.ts': `declare function mount(): void
mount()`
					}
				],
				rejected: [
					{
						'apps/notes/src/notes/screen.ts': `declare function addPageTelemetry(): void
addPageTelemetry()`
					},
					{'packages/runtime/src/web/client.ts': "export const channel = new BroadcastChannel('notes')"}
				]
			}
		},
		type: 'problem'
	}
})
