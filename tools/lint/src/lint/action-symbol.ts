import {Array, Option, Predicate, String, Struct, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {isFunction, memberName, propertyKey, resolveBinding} from '#lib/ast.ts'
import {SYMBOL_ONLY_MESSAGE, SYSTEM_CONTROL_SYMBOLS} from '#lib/system-controls.ts'

const SYMBOL_KEYS = ['nativeSymbol', 'symbol']
const ACTIONS = ['Command', 'Link', 'Menu']
// A label drawn as its symbol alone: the style, or the helper that sets it.
const SYMBOL_ONLY = /'iconOnly'|\biconModifiers\(/u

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

type ChainedProp = {readonly name: string; readonly value: Option.Option<ESTree.Node>}
type ChainedCall = {readonly args: readonly ESTree.Node[]; readonly name: string}

// The calls on a SwiftUI builder, following its chain and any call that wraps it, such as `press(ui.Button(), 'buttonPress').prop('label', …)`.
function chainedCalls(node: ESTree.Node): readonly ChainedCall[] {
	if (Predicate.isNull(node.parent)) return []
	const call = node.parent.parent
	if (node.parent.type === 'MemberExpression' && node.parent.object === node && call?.type === 'CallExpression') {
		return [
			...Option.toArray(Option.map(memberName(node.parent), name => ({args: call.arguments, name}))),
			...chainedCalls(call)
		]
	}
	if (node.parent.type === 'CallExpression' && node.parent.arguments[0] === node) return chainedCalls(node.parent)
	return []
}

// The symbol of an `Image()` builder handed in as content, such as `ui.Image().prop('systemName', 'trash')`, read down its own chain; none for anything else.
function imageSymbol(node: ESTree.Node): Option.Option<Option.Option<ESTree.Node>> {
	if (node.type !== 'CallExpression' || node.callee.type !== 'MemberExpression') return Option.none()
	const name = memberName(node.callee)
	if (Option.contains(name, 'Image') && Array.isReadonlyArrayEmpty(node.arguments)) return Option.some(Option.none())
	const first = node.arguments[0]
	return Option.map(imageSymbol(node.callee.object), symbol =>
		Option.contains(name, 'prop') && first?.type === 'Literal' && first.value === 'systemName'
			? Option.fromUndefinedOr(node.arguments[1])
			: symbol
	)
}

// The value a chain sets a prop to, when it sets it.
function propValue(props: readonly ChainedProp[], name: string) {
	return pipe(
		props,
		Array.findFirst(prop => prop.name === name),
		Option.flatMap(Struct.get('value'))
	)
}

// A control handed to a column's toolbar as its `accessory`, as the option itself or a binding of that name, outside any function that builds it later.
function inAccessory(node: ESTree.Node): boolean {
	if (Predicate.isNull(node.parent) || isFunction(node.parent)) return false
	if (
		(node.parent.type === 'Property' &&
			node.parent.key.type === 'Identifier' &&
			node.parent.key.name === 'accessory') ||
		(node.parent.type === 'VariableDeclarator' &&
			node.parent.id.type === 'Identifier' &&
			node.parent.id.name === 'accessory')
	) {
		return true
	}
	return inAccessory(node.parent)
}

// A symbol every way the value can turn out is a standard system control's: a literal, or each branch of a choice between them.
function systemSymbol(node: ESTree.Node): boolean {
	if (node.type === 'ConditionalExpression') return systemSymbol(node.consequent) && systemSymbol(node.alternate)
	return node.type === 'Literal' && Predicate.isString(node.value) && Array.contains(SYSTEM_CONTROL_SYMBOLS, node.value)
}

// A button whose whole content is images, so it draws symbols alone, unless each is a standard system control's.
function imagesAlone(node: ESTree.CallExpression) {
	const content = pipe(
		chainedCalls(node),
		Array.filter(call => call.name === 'children'),
		Array.flatMap(Struct.get('args'))
	)
	const images = Array.map(content, imageSymbol)
	return (
		Array.isReadonlyArrayNonEmpty(content) &&
		Array.every(images, Option.isSome) &&
		!Array.every(images, image => Option.exists(Option.flatten(image), systemSymbol))
	)
}

// Why a SwiftUI button or menu would show a word alone or a symbol alone, if it would. A menu may draw its own label, such as the account's picture; a button with a word needs its symbol.
function controlFinding(context: Context, node: ESTree.CallExpression) {
	const button = node.callee.type === 'MemberExpression' && Option.contains(memberName(node.callee), 'Button')
	const props = Array.flatMap(chainedCalls(node), call => {
		const first = call.args[0]
		return call.name === 'prop' && first?.type === 'Literal' && Predicate.isString(first.value)
			? [{name: first.value, value: Option.fromUndefinedOr(call.args[1])}]
			: []
	})
	const names = Array.map(props, Struct.get('name'))
	const system = Option.exists(propValue(props, 'systemImage'), systemSymbol)
	if (button && Array.contains(names, 'label') && !Array.contains(names, 'systemImage')) {
		return Option.some(
			"Give the button its SF Symbol: set `.prop('systemImage', …)` beside its label, so it never shows a word alone."
		)
	}
	// A bar draws a labelled button as its symbol alone, and the Duo moves it into the rail beside the screen.
	if (Array.contains(names, 'label') && inAccessory(node) && !system) {
		return Option.some(
			"A toolbar shows a labelled button's symbol alone: draw its symbol and word as its content with `titledLabel`, as `toolbarControl` draws an action."
		)
	}
	const symbolOnly = Option.exists(propValue(props, 'modifiers'), modifiers =>
		Option.isSome(String.match(context.sourceCode.getText(modifiers), SYMBOL_ONLY))
	)
	return Option.liftPredicate(SYMBOL_ONLY_MESSAGE, () => (symbolOnly && !system) || (button && imagesAlone(node)))
}

// Every action shows an SF Symbol beside its word, in a toolbar, a menu, a row or a swipe, and VoiceOver reads the word. Only a standard system control whose symbol is unambiguous, such as Close or Back, draws its symbol alone.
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
				Option.exists(memberName(node.callee), name => name === 'Button' || name === 'Menu') &&
				Array.isReadonlyArrayEmpty(node.arguments)
			) {
				Option.map(controlFinding(context, node), message => context.report({message, node}))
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
					},
					{
						'apps/gateway/src/people/iphone.ts': `declare const ui: {Button: () => {prop: (name: string, value: unknown) => ReturnType<typeof ui.Button>}}
declare function iconModifiers(label: string): readonly object[]
declare const expanded: boolean
declare const Modifier: {cases: {labelStyle: {make: (options: object) => object}}}
export const close = ui.Button().prop('label', 'Close').prop('systemImage', 'xmark').prop('modifiers', [...iconModifiers('Close')])
export const more = ui
	.Button()
	.prop('label', 'Dismiss')
	.prop('systemImage', expanded ? 'xmark' : 'keyboard.chevron.compact.down')
	.prop('modifiers', [Modifier.cases.labelStyle.make({style: 'iconOnly'})])
export const remove = ui.Button().prop('label', 'Delete').prop('systemImage', 'trash').prop('modifiers', [...iconModifiers('Delete')])
export const allow = ui.Button().prop('label', 'Allow').prop('systemImage', 'checkmark').prop('modifiers', [...iconModifiers('Allow')])`
					},
					{
						'apps/gateway/src/people/iphone.ts': `declare const ui: {Button: () => {children: (...content: object[]) => object}; Image: () => {prop: (name: string, value: string) => ReturnType<typeof ui.Image>}}
export const dismiss = ui.Button().children(ui.Image().prop('systemName', 'xmark'))`
					},
					{
						'apps/gateway/src/people/iphone.ts': `declare const ui: {Button: () => {children: (label: object) => object}}
declare function titledLabel(label: string, symbol: string): object
export const column = {accessory: ui.Button().children(titledLabel('Open on YouTube', 'arrow.up.right')), title: ''}`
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
					},
					{
						'apps/gateway/src/people/iphone.ts': `declare const ui: {Button: () => {prop: (name: string, value: unknown) => ReturnType<typeof ui.Button>}}
declare function iconModifiers(label: string): readonly object[]
export const runs = ui.Button().prop('label', 'Runs').prop('systemImage', 'list.bullet').prop('modifiers', [...iconModifiers('Runs')])`
					},
					{
						'apps/gateway/src/people/iphone.ts': `declare const ui: {Button: () => {prop: (name: string, value: unknown) => ReturnType<typeof ui.Button>}}
export const column = {accessory: ui.Button().prop('label', 'Open on YouTube').prop('systemImage', 'arrow.up.right'), title: ''}`
					},
					{
						'apps/gateway/src/people/iphone.ts': `declare const ui: {Button: () => {prop: (name: string, value: unknown) => ReturnType<typeof ui.Button>}}
declare const shown: boolean
const accessory = shown && ui.Button().prop('label', 'Runs').prop('systemImage', 'list.bullet')
export const column = {accessory, title: ''}`
					},
					{
						'apps/gateway/src/people/iphone.ts': `declare const ui: {Menu: () => {prop: (name: string, value: unknown) => ReturnType<typeof ui.Menu>}}
declare const symbol: string
declare const Modifier: {cases: {labelStyle: {make: (options: object) => object}}}
export const sort = ui.Menu().prop('label', 'Sort').prop('systemImage', symbol).prop('modifiers', [Modifier.cases.labelStyle.make({style: 'iconOnly'})])`
					},
					{
						'apps/gateway/src/people/iphone.ts': `declare const ui: {Button: () => {children: (...content: object[]) => object}; Image: () => {prop: (name: string, value: string) => ReturnType<typeof ui.Image>}}
export const refresh = ui.Button().children(ui.Image().prop('systemName', 'arrow.clockwise'))`
					}
				]
			}
		},
		type: 'problem'
	}
})
