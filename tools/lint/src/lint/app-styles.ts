import {Array, Option, Predicate, String} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'

import {appSource} from '#lib/app-file.ts'
import {memberName, resolveBinding} from '#lib/ast.ts'

// A web component module or stylesheet: a file importing one draws web views.
const WEB_MODULE = /^@deslop\/components\/web(?:\/|$)/u

export const appStyles = defineRule({
	create: context => {
		const file = appSource(context.filename)
		if (file === undefined) return {}
		if (!(
			String.startsWith(file, 'src/web/') ||
			Array.some(
				context.sourceCode.ast.body,
				node =>
					node.type === 'ImportDeclaration' &&
					(node.source.value === 'effect/ui/html' || WEB_MODULE.test(node.source.value))
			)
		)) {
			return {}
		}
		return {
			CallExpression: node => {
				if (node.callee.type !== 'MemberExpression' || !Option.contains(memberName(node.callee), 'style')) return
				const value = node.arguments[0]
				if (value === undefined) return
				const style = resolveBinding(context, value)
				if (
					style.type !== 'ObjectExpression' ||
					Array.every(
						style.properties,
						prop =>
							prop.type === 'Property' &&
							prop.key.type === 'Literal' &&
							Predicate.isString(prop.key.value) &&
							String.startsWith(prop.key.value, '--')
					)
				) {
					return
				}
				context.report({
					message: 'Draw web styles in @deslop/components/web. Pass only measured CSS variables from an app.',
					node
				})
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
