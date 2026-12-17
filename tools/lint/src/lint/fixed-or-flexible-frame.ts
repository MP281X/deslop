import {Array, Option} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'

import {modifierCase, propertyKey} from '#lib/ast.ts'

const FIXED = ['height', 'width']
const FLEXIBLE = ['maxHeight', 'maxWidth', 'minHeight', 'minWidth']

// Expo's frame draws a fixed width or height alone and drops every flexible bound beside it, so a frame is one kind or the other: a fixed height with a flexible width is two frames.
export const fixedOrFlexibleFrame = defineRule({
	create: context => ({
		ObjectExpression: node => {
			if (!modifierCase(node.parent, 'frame')) return
			const keys = Array.getSomes(
				Array.map(node.properties, prop => (prop.type === 'Property' ? propertyKey(prop) : Option.none()))
			)
			const fixed = Array.filter(keys, key => Array.contains(FIXED, key))
			const flexible = Array.filter(keys, key => Array.contains(FLEXIBLE, key))
			if (Array.isReadonlyArrayNonEmpty(fixed) && Array.isReadonlyArrayNonEmpty(flexible)) {
				context.report({
					message: `Expo ignores ${Array.join(flexible, ' and ')} beside a fixed ${Array.join(fixed, ' and ')}. Give each its own frame.`,
					node
				})
			}
		}
	}),
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'apps/stash/src/notes/iphone.ts': `declare const Modifier: {cases: {frame: {make: (value: object) => object}}}
export const picture = [Modifier.cases.frame.make({height: 200}), Modifier.cases.frame.make({maxWidth: Infinity})]`
					}
				],
				rejected: [
					{
						'apps/stash/src/notes/iphone.ts': `declare const Modifier: {cases: {frame: {make: (value: object) => object}}}
export const picture = Modifier.cases.frame.make({height: 200, maxWidth: Infinity})`
					}
				]
			}
		},
		type: 'problem'
	}
})
