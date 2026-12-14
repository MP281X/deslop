import {Array, Option, Predicate, String} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {appSource} from '#lib/app-file.ts'
import {memberName, resolveBinding} from '#lib/ast.ts'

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

function measured(context: Context, value: ESTree.Node) {
	const style = resolveBinding(context, value)
	return (
		style.type === 'ObjectExpression' &&
		Array.every(
			style.properties,
			prop =>
				prop.type === 'Property' &&
				prop.key.type === 'Literal' &&
				Predicate.isString(prop.key.value) &&
				String.startsWith(prop.key.value, '--') &&
				prop.value.type !== 'Literal'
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
			!(Predicate.isNotUndefined(file) && String.startsWith(file, 'src/web/'))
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
					if (Predicate.isNotUndefined(file) && !measured(context, value)) {
						context.report({
							message: 'Draw web styles in @deslop/components/web. Pass only measured CSS variables from an app.',
							node
						})
					} else if (styled(context, node.callee.object)) {
						context.report({
							message: 'HTML replaces a previous style. Compose the base and variant in one .style() call.',
							node
						})
					}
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
					Predicate.isNotUndefined(file) &&
					Predicate.isString(node.value) &&
					Option.isSome(String.match(node.value, /^var\(--design-(?:accent-)?[a-z-]+\)$/u))
				) {
					context.report({message: 'Use the typed colors from @deslop/components/styles.', node})
				}
			}
		}
	},
	meta: {
		docs: {
			examples: {
				accepted: [
					{'apps/auth/src/web/main.ts': "export function mark(size: number) { return {'--size': `${size}px`} }"},
					{
						'apps/stash/src/home/iphone.ts': `declare const view: {style: (value: object) => object}
export function frame() { return view.style({flex: 1}) }`
					}
				],
				rejected: [
					{
						'packages/components/src/web/read.ts': `import type {Html} from 'effect/ui/html'
export function line(h: Html.H<never>) {return h.span.style({gap:'8px'}).class('title').style({opacity:'0.5'})}`
					},
					{'apps/stash/src/web/main.ts': "export function open() {return document.querySelector('.stash-search')}"},
					{'apps/auth/src/web/main.ts': "export const color = 'var(--design-accent-auth)'"},

					{
						'apps/auth/src/web/main.ts': `declare const span: {style(value: object): object}
export function chevron() { return span.style({display: 'flex'}) }`
					},
					{
						'apps/stash/src/home/web.ts': `import type {WebHost} from '@deslop/components/web/page'
export function failed(h: WebHost) { return h.span.style({color: 'red'}) }`
					}
				]
			}
		},
		type: 'problem'
	}
})
