import {Array, Option, Predicate, String, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {ESTree} from 'vite-plus/lint/plugins'

import {propertyKey} from '#lib/ast.ts'
import {offScale, stylesheetFindings} from '#lib/design-scale.ts'

// A web style's size, weight, radius and spacing come from the design scale; an off-scale value names the scale.
// Where a module writes a stylesheet: an MCP App's `style`, or a constant named for one, such as the MCP template's MCP_STYLE.
function namesStylesheet(parent: ESTree.Node) {
	if (parent.type === 'Property') {
		return !parent.computed && parent.key.type === 'Identifier' && parent.key.name === 'style'
	}
	if (parent.type === 'VariableDeclarator') {
		return parent.id.type === 'Identifier' && Option.isSome(String.match(parent.id.name, /STYLE$/u))
	}
	return false
}

// The stylesheet a template writes, an interpolation standing in as a variable.
function inlineStylesheet(node: ESTree.TemplateLiteral) {
	if (!namesStylesheet(node.parent)) return Option.none<string>()
	return Option.some(
		pipe(
			node.quasis,
			Array.map(quasi => quasi.value.cooked ?? quasi.value.raw),
			Array.join('var(--interpolated)')
		)
	)
}

export const designScale = defineRule({
	create: context => {
		// Every stylesheet a module writes follows the scale a .css file does, wherever it is drawn.
		function TemplateLiteral(node: ESTree.TemplateLiteral) {
			Option.map(inlineStylesheet(node), css => {
				for (const finding of stylesheetFindings(css)) context.report({message: finding.message, node})
			})
		}
		if (
			!Array.some(
				context.sourceCode.ast.body,
				node =>
					node.type === 'ImportDeclaration' &&
					(node.source.value === 'effect/ui/html' ||
						Option.isSome(String.match(node.source.value, /^@deslop\/components\/web(?:\/|$)/u)))
			) &&
			Option.isNone(String.match(context.filename, /\/packages\/components\/src\/web\//u))
		) {
			return {TemplateLiteral}
		}
		return {
			ObjectExpression: node => {
				for (const prop of node.properties) {
					if (prop.type === 'Property' && prop.value.type === 'Literal') {
						const literal = prop.value
						pipe(
							propertyKey(prop),
							Option.flatMap(key =>
								offScale(key, Predicate.isString(literal.value) ? literal.value : `${literal.value}`)
							),
							Option.map(message => context.report({message, node: literal}))
						)
					}
				}
			},
			TemplateLiteral
		}
	},
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'packages/components/src/web/label.ts': `import type {WebHost} from '@deslop/components/web/page'
export function label(h: WebHost) { return h.span.style({font: '500 12px/16px var(--font)', gap: '8px', padding: '0 24px'}) }
export function inset(h: WebHost) { return h.span.style({borderRadius: '0', paddingBlockStart: 'calc((48px - 28px) / 2)'}) }
export function readout(h: WebHost) { return h.span.style({font: '500 24px/28px var(--font)', paddingInline: '32px'}) }`,
						'page.d.ts': `declare module '@deslop/components/web/page' {
	type Element = {readonly style: (value: object) => object}
	export type WebHost = {readonly div: Element; readonly h1: Element; readonly span: Element}
}`
					},
					{'apps/stash/src/home/iphone.ts': "export const frame = {fontSize: '17px', padding: '15px'}"},
					{
						'apps/gateway/src/ai-proxy/mcp-app.ts':
							"export const view = {style: `#out summary::before{content:'▸' / '';padding:8px}`}"
					}
				],
				rejected: [
					{
						'packages/components/src/web/label.ts': `import type {WebHost} from '@deslop/components/web/page'
export function body(h: WebHost) { return h.span.style({fontSize: '14px'}) }`,
						'page.d.ts': `declare module '@deslop/components/web/page' {
	type Element = {readonly style: (value: object) => object}
	export type WebHost = {readonly div: Element; readonly h1: Element; readonly span: Element}
}`
					},
					{
						'packages/components/src/web/label.ts': `import type {WebHost} from '@deslop/components/web/page'
export function control(h: WebHost) { return h.span.style({borderRadius: '6px'}) }`,
						'page.d.ts': `declare module '@deslop/components/web/page' {
	type Element = {readonly style: (value: object) => object}
	export type WebHost = {readonly div: Element; readonly h1: Element; readonly span: Element}
}`
					},
					{
						'apps/gateway/src/ai-proxy/mcp-app.ts':
							"export const view = {style: `#out summary::before{content:'▸';color:var(--ink3)}`}"
					},
					{'packages/runtime/src/server/mcp-app.ts': 'const MCP_STYLE = `#out .row{padding:10px}`\nexport {MCP_STYLE}'},
					{
						'apps/scope/src/list/web.ts': `import type {WebHost} from '@deslop/components/web/page'
export function label(h: WebHost) { return h.span.style({fontSize: '19px'}) }`,
						'page.d.ts': `declare module '@deslop/components/web/page' {
	type Element = {readonly style: (value: object) => object}
	export type WebHost = {readonly div: Element; readonly h1: Element; readonly span: Element}
}`
					},
					{
						'apps/scope/src/list/web.ts': `import type {WebHost} from '@deslop/components/web/page'
export function label(h: WebHost) { return h.span.style({fontWeight: '560'}) }`,
						'page.d.ts': `declare module '@deslop/components/web/page' {
	type Element = {readonly style: (value: object) => object}
	export type WebHost = {readonly div: Element; readonly h1: Element; readonly span: Element}
}`
					},
					{
						'apps/scope/src/list/web.ts': `import type {WebHost} from '@deslop/components/web/page'
export function label(h: WebHost) { return h.span.style({padding: '10px 14px'}) }`,
						'page.d.ts': `declare module '@deslop/components/web/page' {
	type Element = {readonly style: (value: object) => object}
	export type WebHost = {readonly div: Element; readonly h1: Element; readonly span: Element}
}`
					},
					{
						'apps/scope/src/list/web.ts': `import type {WebHost} from '@deslop/components/web/page'
export function card(h: WebHost) { return h.div.style({borderRadius: '7px'}) }`,
						'page.d.ts': `declare module '@deslop/components/web/page' {
	type Element = {readonly style: (value: object) => object}
	export type WebHost = {readonly div: Element; readonly h1: Element; readonly span: Element}
}`
					},
					{
						'apps/scope/src/list/web.ts': `import type {WebHost} from '@deslop/components/web/page'
export function title(h: WebHost) { return h.h1.style({font: '650 24px/1.2 var(--font-sans)'}) }`,
						'page.d.ts': `declare module '@deslop/components/web/page' {
	type Element = {readonly style: (value: object) => object}
	export type WebHost = {readonly div: Element; readonly h1: Element; readonly span: Element}
}`
					}
				]
			}
		},
		type: 'problem'
	}
})
