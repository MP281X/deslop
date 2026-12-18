import {Array, Option, Predicate} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'

import {appSource} from '#lib/app-file.ts'
import {memberName} from '#lib/ast.ts'
import {isTestFile} from '#lib/test-api.ts'

// The spans of the shared range menu.
const SPANS = ['10m', '1h', '24h', '7d', '30d']

// Every page with history offers the same range menu, `10 min · 1 h · 24 h · 7 d · 30 d`, from the shared `Range`: an app's own list of spans drifts from the others.
export const oneRange = defineRule({
	create: context => {
		if (Predicate.isUndefined(appSource(context.filename)) || isTestFile(context)) return {}
		return {
			CallExpression: node => {
				if (
					node.callee.type !== 'MemberExpression' ||
					!Option.contains(memberName(node.callee), 'Literals') ||
					node.callee.object.type !== 'Identifier' ||
					node.callee.object.name !== 'Schema'
				) {
					return
				}
				const list = node.arguments[0]
				if (list?.type !== 'ArrayExpression') return
				if (
					Array.some(
						list.elements,
						element =>
							element?.type === 'Literal' && Predicate.isString(element.value) && Array.contains(SPANS, element.value)
					)
				) {
					context.report({
						message:
							'Offer the shared `Range` from `@deslop/components/range`, so every range menu holds the same spans in every app.',
						node
					})
				}
			}
		}
	},
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'apps/gateway/src/reads.ts': `import {Schema} from 'effect'
export type Section = typeof Section.Type
export const Section = Schema.Literals(['usage', 'people'])`
					}
				],
				rejected: [
					{
						'apps/gateway/src/reads.ts': `import {Schema} from 'effect'
export const SpendRange = Schema.Literals(['1h', '24h', '7d', '30d'])`
					}
				]
			}
		},
		type: 'problem'
	}
})
