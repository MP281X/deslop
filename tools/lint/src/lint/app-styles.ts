import {Array, Function, Option, Predicate, Record, String, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {appSource} from '#lib/app-file.ts'
import {memberName, propertyKey, resolveBinding} from '#lib/ast.ts'
import {literalColour} from '#lib/design-scale.ts'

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
		return {
			CallExpression: node => {
				if (node.callee.type !== 'MemberExpression') return
				const method = Option.getOrUndefined(memberName(node.callee))
				const value = node.arguments[0]
				if (Predicate.isUndefined(method) || Predicate.isUndefined(value)) return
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
				if (Array.contains(['closest', 'matches', 'querySelector', 'querySelectorAll'], method)) {
					const selector = resolveBinding(context, value)
					if (
						selector.type === 'Literal' &&
						Predicate.isString(selector.value) &&
						Option.isSome(String.match(selector.value, /(?:^|[\s,>+~])\.[a-zA-Z_-]/u))
					) {
						context.report({
							message:
								'Use an Effect ref or a semantic attribute to find this control. CSS class names belong to its presentation.',
							node
						})
					}
				}
			},
			Literal: node => {
				if (
					Predicate.isString(node.value) &&
					((Predicate.isNotUndefined(file) &&
						Option.isSome(
							String.match(
								node.value,
								/^var\(--(?:canvas|edge|error|hairline|healthy|hover|inactive|ink[23]?|mark|overlay|pressed|progress|scrim|selected|tile|track|warning)\)$/u
							)
						)) ||
						(node.parent.type === 'Property' &&
							node.parent.value === node &&
							literalColour(Option.getOrElse(propertyKey(node.parent), Function.constant('')), node.value)))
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
						'apps/scope/src/list/web.ts': `import {row} from '@deslop/components/web/styles'
declare const title: {style: (value: object) => object}
export function heading() { return title.style({...row, gap: '8px'}) }`,
						'styles.d.ts': `declare module '@deslop/components/web/styles' {
	export const row: {readonly alignItems: 'center'; readonly display: 'flex'}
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
					{'apps/auth/src/home/iphone.ts': "export const tint = {style: '#dd3322'}"},
					{'apps/scope/src/web/main.ts': "export const tone = 'var(--healthy)'"},
					{
						'packages/components/src/web/read.ts': `import type {Html} from 'effect/ui/html'
export function line(h: Html.H<never>) {return h.span.style({gap:'8px'}).class('title').style({opacity:'0.5'})}`
					},
					{'apps/stash/src/web/main.ts': "export function open() {return document.querySelector('.stash-search')}"},
					{'apps/auth/src/web/main.ts': "export const color = 'var(--ink2)'"},
					{'apps/auth/src/web/main.ts': "export const style = {color: '#141414'}"},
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
