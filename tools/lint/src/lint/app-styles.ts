import {Array, Option, Predicate, String} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'

import {appFile} from '#lib/app-file.ts'
import {memberName, resolveBinding} from '#lib/ast.ts'

export const appStyles = defineRule({
	create: context => {
		const file = Option.getOrUndefined(appFile(context.filename, []))
		if (file === undefined || !String.startsWith(file, 'src/')) return {}
		const web =
			String.startsWith(file, 'src/web/') ||
			Array.some(
				context.sourceCode.ast.body,
				node =>
					node.type === 'ImportDeclaration' &&
					node.source.value === 'effect/ui/html' &&
					Array.some(
						node.specifiers,
						spec =>
							spec.type === 'ImportSpecifier' && spec.imported.type === 'Identifier' && spec.imported.name === 'Html'
					)
			)
		if (!web) return {}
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
					{'apps/auth/src/web/main.ts': "export function mark(size: number) { return {'--size': `${size}px`} }"}
				],
				rejected: [
					{
						'apps/auth/src/web/main.ts': `declare const span: {style(value: object): object}
export function chevron() { return span.style({display: 'flex'}) }`
					}
				]
			}
		},
		type: 'problem'
	}
})
