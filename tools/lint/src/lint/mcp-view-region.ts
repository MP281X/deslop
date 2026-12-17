import {Array, Predicate, String} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {appSource} from '#lib/app-file.ts'
import {isImportBinding} from '#lib/imports.ts'

const RUNTIME = '@deslop/runtime/server/mcp-app'

// An app's own module, by a relative path or its `#` imports.
const LOCAL = /^(?:\.{1,2}\/|#)/u

// A module that draws a page's regions, or the mcp-app.ts that chooses one of them.
const REGION = /(?:^|\/)(?:web|view|mcp-app)\.ts$/u

// The web's primitives, which only their own package hands out.
const PRIMITIVES = /^@deslop\/components\/web(?:\/|$)/u

const RE_EXPORT =
	"Import the web's primitives from @deslop/components where they are used; an app module never hands them on, so a view can't reach one through it."

const MESSAGE =
	"An mcp-app.ts only chooses which page region to show: call the page's own list or detail function, imported from the app's web module, with the page's screen model. Rows, wording, primitives and controls stay the page's."

function runtimeCall(context: Context, node: ESTree.CallExpression, name: string) {
	return (
		node.callee.type === 'Identifier' &&
		isImportBinding({context, importedName: name, node: node.callee, source: RUNTIME})
	)
}

// Where a literal may stand in an mcp-app.ts: an import's source, a type, a view's `ui://` address, or the options of its layerMcpView.
function allowedLiteral(node: ESTree.Node): boolean {
	if (Predicate.isNullish(node.parent)) return false
	if (node.parent.type === 'ImportDeclaration' || String.startsWith(node.parent.type, 'TS')) return true
	if (
		node.parent.type === 'CallExpression' &&
		node.parent.callee.type === 'Identifier' &&
		node.parent.callee.name === 'layerMcpView'
	) {
		return true
	}
	return allowedLiteral(node.parent)
}

// Whether a renderMcp draws a page's region: the region itself, as in `renderMcp(ReadingSections)`, or a call of it with the screen model, imported from the app's web module or its mcp-app.ts.
function drawsPageRegion(context: Context, node: ESTree.CallExpression) {
	const view = node.arguments[0]
	const body = view?.type === 'ArrowFunctionExpression' ? view.body : view
	const region = body?.type === 'CallExpression' ? body.callee : body
	return (
		region?.type === 'Identifier' &&
		isImportBinding({context, node: region, source: LOCAL}) &&
		isImportBinding({context, node: region, source: REGION})
	)
}

// A name that stands for a web primitive: imported from its package by this module, under any name.
function primitiveName(context: Context, node: ESTree.Node) {
	if (node.type !== 'Identifier') return false
	const name = node.name
	return Array.some(
		context.sourceCode.ast.body,
		statement =>
			statement.type === 'ImportDeclaration' &&
			PRIMITIVES.test(statement.source.value) &&
			Array.some(statement.specifiers, specifier => specifier.local.name === name)
	)
}

export const mcpViewRegion = defineRule({
	create: context => {
		const app = appSource(context.filename)
		if (Predicate.isUndefined(app)) return {}
		const own = String.endsWith(app, '/mcp-app.ts')
		// A file that serves a view's `<tool>_view` draws it only through its mcp-app.ts.
		const servesViews = Array.some(
			context.sourceCode.ast.body,
			statement =>
				statement.type === 'ImportDeclaration' &&
				statement.source.value === RUNTIME &&
				Array.some(
					statement.specifiers,
					specifier =>
						specifier.type === 'ImportSpecifier' &&
						specifier.imported.type === 'Identifier' &&
						specifier.imported.name === 'resultView'
				)
		)
		return {
			CallExpression: node => {
				if (runtimeCall(context, node, 'layerMcpView') && !own) {
					context.report({message: 'Declare an MCP view in its feature’s mcp-app.ts.', node})
					return
				}
				if (servesViews && runtimeCall(context, node, 'renderMcp')) {
					if (!drawsPageRegion(context, node)) {
						context.report({
							message:
								"Draw a tool's view with the page's own region, from the app's web module or the region its mcp-app.ts chooses, not with rows of its own.",
							node
						})
					}
					return
				}
				if (!own || node.callee.type !== 'MemberExpression') return
				// Choosing between regions may read an Option or an Array, as `Option.match` does; any other method builds markup of its own, such as a primitive's `.attr`.
				if (
					node.callee.object.type !== 'Identifier' ||
					!isImportBinding({context, node: node.callee.object, source: 'effect'})
				) {
					context.report({message: MESSAGE, node})
				}
			},
			// An app module hands a primitive on: `export {Table} from …`, `export * from …`, `export {Table}` or `export const Grid = Table`.
			ExportAllDeclaration: node => {
				if (PRIMITIVES.test(node.source.value)) context.report({message: RE_EXPORT, node})
			},
			ExportNamedDeclaration: node => {
				if (Predicate.isNotNullish(node.source)) {
					if (PRIMITIVES.test(node.source.value)) context.report({message: RE_EXPORT, node})
					return
				}
				for (const specifier of node.specifiers) {
					if (primitiveName(context, specifier.local)) context.report({message: RE_EXPORT, node: specifier})
				}
				if (node.declaration?.type !== 'VariableDeclaration') return
				for (const declarator of node.declaration.declarations) {
					if (Predicate.isNotNullish(declarator.init) && primitiveName(context, declarator.init)) {
						context.report({message: RE_EXPORT, node: declarator})
					}
				}
			},
			ImportDeclaration: node => {
				if (!own || node.importKind === 'type') return
				if (!(
					node.source.value === 'effect' ||
					// An app's own values reach a view only from a module that draws the page's regions.
					(LOCAL.test(node.source.value) && REGION.test(node.source.value)) ||
					(node.source.value === RUNTIME &&
						Array.every(
							node.specifiers,
							specifier =>
								(specifier.type === 'ImportSpecifier' && specifier.importKind === 'type') ||
								(specifier.type === 'ImportSpecifier' &&
									specifier.imported.type === 'Identifier' &&
									specifier.imported.name === 'layerMcpView')
						))
				)) {
					context.report({message: MESSAGE, node})
				}
			},
			Literal: node => {
				if (!own || !Predicate.isString(node.value) || String.startsWith(node.value, 'ui://')) return
				if (!allowedLiteral(node)) context.report({message: MESSAGE, node})
			},
			TemplateLiteral: node => {
				if (own && !allowedLiteral(node)) context.report({message: MESSAGE, node})
			}
		}
	},
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'apps/stash/src/notes/mcp-app.ts': `import {Option} from 'effect'
import type {WebHost} from '@deslop/components/web/page'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'
import {noteDetail, notesTable} from '#home/web.ts'
import type {Note} from '#home/web.ts'
export const NOTES: AppUri = 'ui://stash/notes'
export function notesView(h: WebHost, notes: readonly Note[], open: Option.Option<Note>) {
	return Option.match(open, {onNone: () => notesTable(h, notes), onSome: note => noteDetail(h, note)})
}
export const notesResource = layerMcpView({name: 'Notes', tool: 'search_notes', uri: NOTES})`,
						'modules.d.ts': `declare module '@deslop/runtime/server/mcp-app' {
	export type AppUri = \`ui://\${string}\`
	export function layerMcpView(options: object): object
}
declare module '@deslop/components/web/page' {
	export type WebHost = object
}
declare module '#home/web.ts' {
	export type Note = {readonly title: string}
	export function noteDetail(h: object, note: Note): object
	export function notesTable(h: object, notes: readonly Note[]): object
}`
					},
					{
						'apps/stash/src/notes/handlers.ts': `import {renderMcp, resultView} from '@deslop/runtime/server/mcp-app'
import {notesTable} from '#home/web.ts'
import type {Note} from '#home/web.ts'
export const notesView = resultView({}, 'ui://stash/notes')
export function drawNotes(notes: readonly Note[]) {
	return renderMcp(h => notesTable(h, notes))
}`,
						'modules.d.ts': `declare module '@deslop/runtime/server/mcp-app' {
	export function renderMcp(view: (h: object) => unknown): object
	export function resultView(tool: object, uri: string): object
}
declare module '#home/web.ts' {
	export type Note = {readonly title: string}
	export function notesTable(h: object, notes: readonly Note[]): object
}`
					},
					{
						'apps/gateway/src/sign-ins/handlers.ts': `import {Page} from '@deslop/components/web/shell'
import {renderMcp} from '@deslop/runtime/server/mcp-app'
export const waiting = renderMcp(h => Page(h, {title: 'Sign in'}))`,
						'modules.d.ts': `declare module '@deslop/runtime/server/mcp-app' {
	export function renderMcp(view: (h: object) => unknown): object
}
declare module '@deslop/components/web/shell' {
	export function Page(h: object, options: object): object
}`
					}
				],
				rejected: [
					{
						'apps/stash/src/notes/primitives.ts': "export {Table} from '@deslop/components/web/table'",
						'mcp-app.d.ts': `declare module '@deslop/components/web/table' {
	export function Table(h: object, options: object): object
}`
					},
					{
						'apps/stash/src/notes/web.ts': `import {Table} from '@deslop/components/web/table'

export const Grid = Table`,
						'mcp-app.d.ts': `declare module '@deslop/components/web/table' {
	export function Table(h: object, options: object): object
}`
					},
					{
						'apps/stash/src/notes/grid.ts': `export function grid(h: object, rows: readonly object[]) {
	return [h, rows]
}`,
						'apps/stash/src/notes/mcp-app.ts': `import type {WebHost} from '@deslop/components/web/page'
import {grid} from './grid.ts'
export function notesView(h: WebHost, rows: readonly object[]) {
	return grid(h, rows)
}`,
						'mcp-app.d.ts': `declare module '@deslop/components/web/page' {
	export type WebHost = object
}`
					},
					{
						'apps/stash/src/notes/mcp-app.ts': `import {Table} from '@deslop/components/web/table'
import type {WebHost} from '@deslop/components/web/page'
export function notesView(h: WebHost) { return Table(h, {columns: [], key: 'notes', label: 'Notes', rows: []}) }`,
						'mcp-app.d.ts': `declare module '@deslop/components/web/table' {
	export function Table(h: object, options: object): object
}
declare module '@deslop/components/web/page' {
	export type WebHost = object
}`
					},
					{
						'apps/gateway/src/people/mcp-app.ts': `import {peopleTable} from '#home/web.ts'
declare const h: object
export const view = peopleTable(h).attr('data-call', 'admit_person')`
					},
					{
						'apps/deploy/src/inventory/mcp-app.ts': `import {appsTable} from '#home/view.ts'
declare const h: object
export const view = appsTable(h, {title: 'HTTPS'})`
					},
					{
						'apps/scope/src/traces/mcp-app.ts': `import {Tool} from 'effect/ai'
export const showTrace = Tool.make('show_trace', {})`
					},
					{
						'apps/opm/src/chapters/mcp.ts': `import {layerMcpView} from '@deslop/runtime/server/mcp-app'
export const latestResource = layerMcpView({name: 'Latest chapters', tool: 'latest_chapters', uri: 'ui://opm/latest'})`,
						'mcp-app.d.ts': `declare module '@deslop/runtime/server/mcp-app' {
	export function layerMcpView(options: object): object
}`
					},
					{
						'apps/portfolio/src/profile/mcp.ts': `import {renderMcp, resultView} from '@deslop/runtime/server/mcp-app'
import {Section} from '@deslop/components/web/detail'
declare const tool: object
export const view = resultView(tool, 'ui://portfolio/profile')
export const draw = renderMcp(h => Section(h, {label: 'Projects'}))`,
						'mcp-app.d.ts': `declare module '@deslop/runtime/server/mcp-app' {
	export function renderMcp(view: (h: object) => unknown): object
	export function resultView(tool: object, uri: string): object
}
declare module '@deslop/components/web/detail' {
	export function Section(h: object, options: object): object
}`
					}
				]
			}
		},
		type: 'problem'
	}
})
