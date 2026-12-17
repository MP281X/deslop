import {Array, Function, Option, Predicate, Record, String, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {appSource} from '#lib/app-file.ts'
import {memberName, propertyKey, resolveBinding} from '#lib/ast.ts'
import {colourLiteral, literalColour} from '#lib/design-scale.ts'

// A web component module or stylesheet: a file importing one draws web views.
const WEB_MODULE = /^@deslop\/components\/web(?:\/|$)/u

// Follow only the receiver. A styled child passed to .children() has its own style.
function styled(context: Context, receiver: ESTree.Node, seen: readonly ESTree.Node[] = []): boolean {
	const node = resolveBinding(context, receiver)
	if (
		Array.some(seen, previous => previous === node) ||
		node.type !== 'CallExpression' ||
		node.callee.type !== 'MemberExpression'
	) {
		return false
	}
	return Option.contains(memberName(node.callee), 'style') || styled(context, node.callee.object, [...seen, node])
}

// The declarations a style sets, where this file spells them out: its own keys and those of the objects it spreads.
function declared(context: Context, value: ESTree.Node, seen: readonly ESTree.Node[] = []): readonly string[] {
	const style = resolveBinding(context, value)
	if (style.type !== 'ObjectExpression' || Array.some(seen, previous => previous === style)) return []
	return Array.dedupe(
		Array.flatMap(style.properties, prop =>
			prop.type === 'SpreadElement'
				? declared(context, prop.argument, [...seen, style])
				: Option.toArray(propertyKey(prop))
		)
	)
}

// A style that sets only CSS variables, where this file spells out every key, through the objects it spreads.
function onlyVariables(context: Context, value: ESTree.Node, seen: readonly ESTree.Node[] = []): boolean {
	const style = resolveBinding(context, value)
	if (style.type !== 'ObjectExpression' || Array.some(seen, previous => previous === style)) return false
	return Array.every(style.properties, prop =>
		prop.type === 'SpreadElement'
			? onlyVariables(context, prop.argument, [...seen, style])
			: Option.exists(propertyKey(prop), String.startsWith('--'))
	)
}

// Why an app's call restyles the system, if it does: a class it names, or a style beyond a primitive's documented variables.
function overrideOf(context: Context, method: string, value: ESTree.Node) {
	if (method === 'class') {
		return 'Compose a primitive from @deslop/components/web instead of naming a class: an app has no stylesheet, and a system class belongs to its primitive.'
	}
	if (method === 'style' && !onlyVariables(context, value)) {
		return 'Compose a primitive from @deslop/components/web instead of restyling it: an app sets only the CSS variables a primitive documents.'
	}
	return undefined
}

// Whether a DOM query finds its element by a class name.
function findsByClass(context: Context, method: string, value: ESTree.Node) {
	if (!Array.contains(['closest', 'matches', 'querySelector', 'querySelectorAll'], method)) return false
	const selector = resolveBinding(context, value)
	return (
		selector.type === 'Literal' &&
		Predicate.isString(selector.value) &&
		Option.isSome(String.match(selector.value, /(?:^|[\s,>+~])\.[a-zA-Z_-]/u))
	)
}

// A class or style set as an attribute is the same override by another door: `.attr('class', …)` or `.attrs({style: …})`.
function attributeOverrides(context: Context, method: string, args: ESTree.CallExpression['arguments']) {
	const value = args[0]
	if (method === 'attr' && value?.type === 'Literal' && Predicate.isString(value.value)) {
		return Option.toArray(
			Option.map(Option.fromUndefinedOr(overrideOf(context, value.value, args[1] ?? value)), message => ({
				message,
				node: value
			}))
		)
	}
	if (method !== 'attrs' || value?.type !== 'ObjectExpression') return []
	return Array.flatMap(value.properties, prop =>
		prop.type === 'Property'
			? pipe(
					propertyKey(prop),
					Option.flatMap(name => Option.fromUndefinedOr(overrideOf(context, name, prop.value))),
					Option.map(message => ({message, node: prop.key})),
					Option.toArray
				)
			: []
	)
}

export const appStyles = defineRule({
	create: context => {
		const file = appSource(context.filename)
		if (
			!Array.some(
				context.sourceCode.ast.body,
				node =>
					node.type === 'ImportDeclaration' &&
					(node.source.value === 'effect/ui/html' || WEB_MODULE.test(node.source.value))
			) &&
			!(Predicate.isNotUndefined(file) && (String.startsWith(file, 'src/web/') || String.endsWith(file, '/iphone.ts')))
		) {
			return {}
		}
		// An app's web view: its look is the system's, so it neither names classes nor sets styles beyond a primitive's documented variables.
		const composes = Predicate.isNotUndefined(file) && !String.endsWith(file, '/iphone.ts')
		return {
			CallExpression: node => {
				if (node.callee.type !== 'MemberExpression') return
				const method = Option.getOrUndefined(memberName(node.callee))
				const value = node.arguments[0]
				if (Predicate.isUndefined(method) || Predicate.isUndefined(value)) return
				const overridden = composes ? overrideOf(context, method, value) : undefined
				if (Predicate.isNotUndefined(overridden)) {
					// At the method itself, so a page that truly styles itself, such as Portfolio's printable CV, can say why on that line alone, apart from the line that builds the element.
					context.report({message: overridden, node: node.callee.property})
					return
				}
				if (composes) Array.forEach(attributeOverrides(context, method, node.arguments), found => context.report(found))
				if (method === 'style') {
					if (styled(context, node.callee.object)) {
						context.report({
							message: 'HTML replaces a previous style. Compose the base and variant in one .style() call.',
							node
						})
						return
					}
					const style = resolveBinding(context, value)
					if (style.type !== 'ObjectExpression') return
					pipe(
						style.properties,
						Array.flatMap(prop => (prop.type === 'SpreadElement' ? declared(context, prop.argument) : [])),
						Array.groupBy(Function.identity),
						Record.findFirst(keys => keys.length > 1),
						Option.map(entry => {
							context.report({
								message: `Two spreads both set ${entry[0]}. Spread one and set the property once after it.`,
								node: style
							})
						})
					)
					return
				}
				if (findsByClass(context, method, value)) {
					context.report({
						message:
							'Use an Effect ref or a semantic attribute to find this control. CSS class names belong to its presentation.',
						node
					})
				}
			},
			Literal: node => {
				// Read once, so the string check narrows it inside the callback.
				const text = node.value
				if (
					Predicate.isString(text) &&
					((Predicate.isNotUndefined(file) && Option.isSome(String.match(text, /^var\(--[\w-]+\)$/u))) ||
						(node.parent.type === 'Property' &&
							node.parent.value === node &&
							Option.exists(
								propertyKey(node.parent),
								key => literalColour(key, text) || (String.startsWith(key, '--') && colourLiteral(text))
							)))
				) {
					context.report({message: 'Use the typed colors from @deslop/components/tokens.', node})
				}
			}
		}
	},
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'apps/scope/src/list/web.ts': `import {Meta} from '@deslop/components/web/table'
export function span(h: object, from: string) { return [Meta(h, from), Meta(h, 'now')] }`,
						'table.d.ts': `declare module '@deslop/components/web/table' {
	export function Meta(h: object, text: string): object
}`
					},
					{
						'apps/scope/src/bars/web.ts': `import {Meta} from '@deslop/components/web/table'
declare const bars: {style: (value: object) => object}
export function tall(h: object, height: number) { return [Meta(h, 'peak'), bars.style({'--bars-height': \`\${height}px\`})] }`
					},
					{
						'apps/portfolio/src/title/view.ts': `import {Meta} from '@deslop/components/web/table'
declare const title: {class: (value: string) => object}
export function heading(h: object) {
	return [
		Meta(h, 'role'),
		title
			// oxlint-disable-next-line @deslop/lint/app-styles -- the public page lays itself out from the shared portfolio sheet
			.class('portfolio-title')
	]
}`
					},
					{
						'packages/components/src/web/read.ts': `import type {Html} from 'effect/ui/html'
const BASE = {alignItems: 'center', display: 'flex'} as const
export function line(h: Html.H<never>, at: number) {return h.span.style({...BASE, '--at': \`\${at}\`, display: 'grid'})}`
					},
					{
						'apps/stash/src/home/iphone.ts': `declare const view: {style: (value: object) => object}
export function frame() { return view.style({flex: 1}) }`
					}
				],
				rejected: [
					{
						'apps/portfolio/src/title/view.ts': `import {Meta} from '@deslop/components/web/table'
declare const title: {class: (value: string) => object}
export function heading(h: object) { return [Meta(h, 'role'), title.class('portfolio-title')] }`
					},
					{
						'apps/scope/src/axis/web.ts': `import {Meta} from '@deslop/components/web/table'
export const quiet = Meta
declare const when: {class: (value: string) => object}
export function axis() { return when.class('ui-meta') }`
					},
					{
						'apps/stash/src/row/web.ts': `import {Meta} from '@deslop/components/web/table'
export const quiet = Meta
declare const row: {style: (value: object) => object}
export function tight() { return row.style({minHeight: '36px', padding: '0 12px'}) }`
					},
					{
						'apps/scope/src/clip/web.ts': `import {truncate} from '@deslop/components/web/table'
declare const name: {style: (value: object) => object}
export function clipped() { return name.style(truncate) }`
					},
					{'apps/gateway/src/home/iphone.ts': "export const tint = {style: '#dd3322'}"},
					{'apps/scope/src/web/main.ts': "export const tone = 'var(--healthy)'"},
					{
						'packages/components/src/web/read.ts': `import type {Html} from 'effect/ui/html'
export function line(h: Html.H<never>) {return h.span.style({gap:'8px'}).class('title').style({opacity:'0.5'})}`
					},
					{'apps/stash/src/web/main.ts': "export function open() {return document.querySelector('.stash-search')}"},
					{'apps/gateway/src/web/main.ts': "export const color = 'var(--muted)'"},
					{'apps/gateway/src/web/main.ts': "export const style = {'--accent': '#ff0000'}"},
					{'apps/gateway/src/web/main.ts': "export const style = {color: '#141414'}"},
					{
						'apps/stash/src/home/web.ts': `import type {WebHost} from '@deslop/components/web/page'
const row = {alignItems: 'center', display: 'flex'} as const
const stack = {display: 'flex', flexDirection: 'column'} as const
export function failed(h: WebHost) { return h.span.style({...row, ...stack}) }`
					}
				]
			}
		},
		type: 'problem'
	}
})
