import {Array, Option, Predicate} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {memberName, propertyKey, resolveBinding} from '#lib/ast.ts'

const SYMBOL_KEYS = ['nativeSymbol', 'symbol']
const ACTIONS = ['Command', 'Link', 'Menu']

// The keys an action spells out, through the objects it spreads; none when a spread hides some.
function spelled(
	context: Context,
	node: ESTree.Node,
	seen: readonly ESTree.Node[] = []
): Option.Option<readonly string[]> {
	const found = resolveBinding(context, node)
	if (found.type !== 'ObjectExpression' || Array.contains(seen, found)) return Option.none()
	return Option.map(
		Option.all(
			Array.map(found.properties, property =>
				property.type === 'SpreadElement'
					? spelled(context, property.argument, [...seen, found])
					: Option.some(Option.toArray(propertyKey(property)))
			)
		),
		Array.flatten
	)
}

// An action that spells its symbol as `Option.none()` with no `nativeSymbol` beside it, so it still shows a word alone.
function withoutSymbol(context: Context, node: ESTree.Node) {
	const found = resolveBinding(context, node)
	if (found.type !== 'ObjectExpression') return false
	return (
		!Array.some(
			found.properties,
			property => property.type === 'Property' && Option.contains(propertyKey(property), 'nativeSymbol')
		) &&
		Array.some(
			found.properties,
			property =>
				property.type === 'Property' &&
				Option.contains(propertyKey(property), 'symbol') &&
				property.value.type === 'CallExpression' &&
				property.value.callee.type === 'MemberExpression' &&
				Option.contains(memberName(property.value.callee), 'none')
		)
	)
}

// `Control.cases.Command.make({…})`, or a Link or Menu: a control a toolbar, menu or swipe draws. Another union's `Link` case, such as a failure's, is no control.
function actionMake(node: ESTree.CallExpression) {
	return (
		node.callee.type === 'MemberExpression' &&
		Option.contains(memberName(node.callee), 'make') &&
		node.callee.object.type === 'MemberExpression' &&
		Option.exists(memberName(node.callee.object), name => Array.contains(ACTIONS, name)) &&
		node.callee.object.object.type === 'MemberExpression' &&
		Option.contains(memberName(node.callee.object.object), 'cases') &&
		node.callee.object.object.object.type === 'Identifier' &&
		node.callee.object.object.object.name === 'Control'
	)
}

// The `.prop(name, …)` names set on a SwiftUI builder, following its chain and any call that wraps it, such as `press(ui.Button(), 'buttonPress').prop('label', …)`.
function chainedProps(node: ESTree.Node): readonly string[] {
	if (Predicate.isNull(node.parent)) return []
	if (
		node.parent.type === 'MemberExpression' &&
		node.parent.object === node &&
		node.parent.parent.type === 'CallExpression'
	) {
		const first = node.parent.parent.arguments[0]
		return [
			...(Option.contains(memberName(node.parent), 'prop') &&
			first?.type === 'Literal' &&
			Predicate.isString(first.value)
				? [first.value]
				: []),
			...chainedProps(node.parent.parent)
		]
	}
	if (node.parent.type === 'CallExpression' && node.parent.arguments[0] === node) return chainedProps(node.parent)
	return []
}

// Every action shows an SF Symbol beside its word: a toolbar draws the symbol in its glass button, a row or a message beside the word, and VoiceOver reads the word.
export const actionSymbol = defineRule({
	create: context => ({
		CallExpression: node => {
			if (actionMake(node)) {
				const options = node.arguments[0]
				if (Predicate.isUndefined(options)) return
				if (
					Option.exists(
						spelled(context, options),
						found => !Array.some(found, key => Array.contains(SYMBOL_KEYS, key))
					) ||
					withoutSymbol(context, options)
				) {
					context.report({
						message: 'Give the action an SF Symbol: set `symbol` (or `nativeSymbol`) beside its `label`.',
						node: options
					})
				}
				return
			}
			if (
				node.callee.type === 'MemberExpression' &&
				Option.contains(memberName(node.callee), 'Button') &&
				Array.isReadonlyArrayEmpty(node.arguments)
			) {
				const props = chainedProps(node)
				if (Array.contains(props, 'label') && !Array.contains(props, 'systemImage')) {
					context.report({
						message:
							"Give the button its SF Symbol: set `.prop('systemImage', …)` beside its label, so it never shows a word alone.",
						node
					})
				}
			}
		}
	}),
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'apps/gateway/src/people/iphone.ts': `declare const ui: {Button: () => {prop: (name: string, value: string) => ReturnType<typeof ui.Button>}}
declare const Control: {cases: {Command: {make: (options: object) => object}}}
export const approve = ui.Button().prop('label', 'Approve').prop('systemImage', 'checkmark')
export const remove = Control.cases.Command.make({id: 'remove', label: 'Remove', symbol: 'trash'})`
					}
				],
				rejected: [
					{
						'apps/gateway/src/people/iphone.ts': `declare const ui: {Button: () => {prop: (name: string, value: string) => ReturnType<typeof ui.Button>}}
export const approve = ui.Button().prop('label', 'Approve')`
					},
					{
						'apps/gateway/src/people/iphone.ts': `declare const Control: {cases: {Command: {make: (options: object) => object}}}
export const remove = Control.cases.Command.make({id: 'remove', label: 'Remove'})`
					},
					{
						'apps/gateway/src/people/iphone.ts': `declare const Control: {cases: {Command: {make: (options: object) => object}}}
declare const Option: {none: () => object}
export const remove = Control.cases.Command.make({id: 'remove', label: 'Remove', symbol: Option.none()})`
					},
					{
						'apps/gateway/src/people/iphone.ts': `declare const ui: {Button: () => {prop: (name: string, value: string) => ReturnType<typeof ui.Button>}}
declare function press<A>(el: A, event: string): A
export const retry = press(ui.Button(), 'buttonPress').prop('label', 'Retry')`
					}
				]
			}
		},
		type: 'problem'
	}
})
