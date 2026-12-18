import {Array, Option, Predicate, String} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {appSource} from '#lib/app-file.ts'
import {memberName, variableOf} from '#lib/ast.ts'

// What the rule says wherever an app's view builds an element.
const MESSAGE =
	"Compose a primitive from @deslop/components/web, extending one there when none fits: an app's view builds no element of its own."

// What the view helper offers besides elements: element ids, a Command's run, a cached node and the props.
const HELPER = ['id', 'isRunning', 'lazy', 'props']

// The view helper's type, as a web view names it.
const HOST_TYPES = ['H', 'WebHost', 'WebVocabulary']

// A type naming the view helper, such as WebHost or Html.H<M>.
function hostType(type: ESTree.TSType) {
	if (type.type !== 'TSTypeReference') return false
	const name = type.typeName.type === 'TSQualifiedName' ? type.typeName.right : type.typeName
	return name.type === 'Identifier' && Array.contains(HOST_TYPES, name.name)
}

// The view helper: `h` by convention, or a parameter typed as the HTML helper under another name.
function viewHelper(context: Context, node: ESTree.IdentifierReference) {
	return (
		node.name === 'h' ||
		Option.exists(variableOf(context, node), variable =>
			Array.some(
				variable.defs,
				definition =>
					definition.type === 'Parameter' &&
					Option.exists(Option.fromNullishOr(definition.name.typeAnnotation?.typeAnnotation), hostType)
			)
		)
	)
}

// A view file of an app or the app template, outside the iPhone and the tests. A page that truly lays itself out, such as Portfolio's printable CV, says why on each line that builds an element.
function appView(filename: string) {
	const file = appSource(filename)
	return (
		Predicate.isNotUndefined(file) &&
		!String.startsWith(file, 'src/iphone/') &&
		!String.endsWith(file, '/iphone.ts') &&
		!String.endsWith(file, '.test.ts')
	)
}

export const componentsFirst = defineRule({
	create: context => {
		if (!appView(context.filename)) return {}
		return {
			MemberExpression: node => {
				if (node.object.type !== 'Identifier' || !viewHelper(context, node.object)) return
				// A computed name, such as `h[tag]`, can be any element.
				if (!Option.exists(memberName(node), name => Array.contains(HELPER, name))) {
					context.report({message: MESSAGE, node})
				}
			},
			// Taking elements out of the helper, as in \`const {div} = h\`, builds them all the same.
			VariableDeclarator: node => {
				if (node.id.type !== 'ObjectPattern' || node.init?.type !== 'Identifier' || !viewHelper(context, node.init)) {
					return
				}
				for (const property of node.id.properties) {
					const name =
						property.type === 'Property' && property.key.type === 'Identifier' ? property.key.name : undefined
					if (Predicate.isUndefined(name) || !Array.contains(HELPER, name)) {
						context.report({message: MESSAGE, node: property})
					}
				}
			}
		}
	},
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'apps/gateway/src/people/web.ts': `declare function Dialog(h: object, options: {readonly label: string; readonly text: string}): object
export function ask(h: {readonly id: (name: string) => string}, note: string) { return [Dialog(h, {label: 'Ask first', text: note}), h.id('remove')] }`
					},
					{
						'apps/scope/src/traces/web.ts': `export function heading(h: {readonly id: (name: string) => string}, row: {readonly span: {readonly name: string}}) {
	return {id: h.id(row.span.name), title: \`\${row.span.name} span\`}
}`
					},
					{
						'apps/portfolio/src/cv/view.ts': `import type {WebHost} from '@deslop/components/web/page'
export function title(draw: WebHost) {
	// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
	return [draw.h1, draw.span]
}`
					},
					{
						'apps/stash/src/home/iphone.ts': `declare const h: {readonly text: (text: string) => object}
export const label = h.text('Stash')`
					},
					{
						'packages/components/src/web/prose.ts': `import type {Html} from 'effect/ui/html'
export function ProseParts(h: Html.H<never>) { return [h.div.class('ui-prose'), h.hr] }`
					}
				],
				rejected: [
					{
						'apps/gateway/src/people/web.ts': `import type {WebHost} from '@deslop/components/web/page'
export function note(h: WebHost, text: string) { return h.p.children(text) }`
					},
					{
						'apps/trips/src/tickets/web.ts': `import type {WebHost} from '@deslop/components/web/page'
export function scan(html: WebHost, src: string) { return html.img.attrs({alt: '', src}) }`
					},
					{
						'apps/deploy/src/inventory/mcp-app.ts': `declare const h: {readonly el: (tag: string) => object}
export const disclosure = h.el('details')`
					},
					{
						'apps/portfolio/src/profile/mcp.ts': `import type {Html} from 'effect/ui/html'
export function summary(h: Html.H<never>) { return h['p'] }`
					},
					{
						'tools/create/app/template/src/items/web.ts': `import type {Html} from 'effect/ui/html'
export const root = (h: Html.H<never>) => h.div`
					},
					{
						'apps/stash/src/saved/web.ts': `import type {WebHost} from '@deslop/components/web/page'
export function quote(h: WebHost) { const {blockquote} = h; return blockquote }`
					},
					{
						'apps/scope/src/workspace/web.ts': `import type {WebVocabulary} from '@deslop/components/web/page'
export function frame(elements: WebVocabulary) { return elements.div }`
					},
					{
						'apps/portfolio/src/cv/view.ts': `import type {WebHost} from '@deslop/components/web/page'
export function title(draw: WebHost) { return [draw.h1, draw.span] }`
					},
					{
						'apps/stash/src/saved/web.ts': `import type {WebHost} from '@deslop/components/web/page'
export function any(h: WebHost, tag: 'p' | 'blockquote') { return h[tag] }`
					}
				]
			}
		},
		type: 'problem'
	}
})
