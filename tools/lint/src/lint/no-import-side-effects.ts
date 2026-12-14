import {Array, Option, Predicate, String, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {ESTree} from 'vite-plus/lint/plugins'

import {isFunction, matches, memberName, outermost, variableOf} from '#lib/ast.ts'
import {PHONE_ENTRY, appWorkspace, entryPoints} from '#lib/side-effects.ts'
import {isTestFile, isTimerCall} from '#lib/test-api.ts'

const SOURCE =
	/\/(?<folder>(?:apps|packages|tools)\/[^/]+|tools\/create\/(?:app|package)\/template)\/(?<file>src\/.*)$/u

function allowedImport(folder: string, file: string, source: string) {
	if (appWorkspace(folder)) return matches(/^@deslop\/components\/web\/[\w-]+\.css$/u)(source)
	if (folder !== 'packages/components') return false
	if (file === PHONE_ENTRY) return source === 'react-native/setup-env'
	return String.startsWith(file, './src/web/') && matches(/^\.\/[\w-]+\.css$/u)(source)
}

// Static blocks and immediately invoked functions run with the module. Instance fields and callbacks run later.
function onImport(node: ESTree.Node): boolean {
	if (Predicate.isNull(node.parent)) return true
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
		if (isTestFile(context)) return {}
		const source = Option.getOrUndefined(pipe(context.filename, String.replaceAll('\\', '/'), String.match(SOURCE)))
		const folder = source?.groups?.['folder']
		if (Predicate.isUndefined(folder)) return {}
		const file = `./${source?.groups?.['file']}`
		if (Array.contains(entryPoints(folder), file)) return {}
		function report(node: ESTree.Node) {
			if (onImport(node)) {
				context.report({
					message: 'Move this initialization into the entry point so importing the module runs no work.',
					node
				})
			}
		}
		function globalApi(node: ESTree.Expression | ESTree.Super, names: readonly string[]) {
			const root = node.type === 'MemberExpression' ? node.object : node
			if (
				root.type !== 'Identifier' ||
				Option.exists(variableOf(context, root), variable => Array.isArrayNonEmpty(variable.defs))
			) {
				return false
			}
			if (node.type !== 'MemberExpression') return Array.contains(names, root.name)
			return (
				Array.contains(['self', 'window'], root.name) &&
				Option.exists(memberName(node), name => Array.contains(names, name))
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
			// Oxlint rejects other bare imports. A local exception must still agree with the manifest.
			ImportDeclaration: node => {
				if (node.importKind === 'type' || Array.isArrayNonEmpty(node.specifiers)) return
				if (allowedImport(folder, file, node.source.value)) return
				if (
					String.endsWith(node.source.value, '.css') ||
					Array.some(context.sourceCode.getCommentsBefore(node), comment =>
						String.includes(comment.value, 'oxlint-disable-next-line import/no-unassigned-import')
					)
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
						'apps/notes/src/web/main.ts': `declare function mount(): void
mount()`,
						'packages/runtime/src/web/client.ts': `import {Effect} from 'effect'
export const connect = Effect.sync(() => new window.WebSocket('wss://example.org'))
export const encoder = new TextEncoder()
export const openChannel = Effect.sync(() => new BroadcastChannel('notes'))`
					}
				],
				rejected: [
					{
						'packages/runtime/src/iphone/shell.ts': `// oxlint-disable-next-line import/no-unassigned-import -- Register the handler before the first request.
import './setup.ts'`
					},
					{'packages/components/src/native/design.ts': "import './base.css'"},
					{'tools/create/package/template/src/shared/schema.ts': "import './base.css'"},
					{'tools/create/app/template/src/items/web.ts': "import './theme.css'"},
					{
						'apps/notes/src/notes/screen.ts': `declare function addPageTelemetry(): void
addPageTelemetry()`
					},
					{'packages/runtime/src/web/client.ts': "export const channel = new BroadcastChannel('notes')"},
					{'packages/runtime/src/web/client.ts': "export const socket = new window.WebSocket('wss://example.org')"}
				]
			}
		},
		type: 'problem'
	}
})
