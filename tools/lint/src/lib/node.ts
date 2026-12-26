import {Array, Number, Option, Predicate, String, Struct, pipe} from 'effect'

import type {Context, ESTree, Scope} from 'vite-plus/lint/plugins'

export type Property = Extract<ESTree.ObjectExpression['properties'][number], {type: 'Property'}>
// A place in the tree a node may leave empty, as the tree's own types write one.
export type Slot = ESTree.Node | ESTree.CallExpression['typeArguments']
export type FunctionNode = ESTree.Function | ESTree.ArrowFunctionExpression

export function matches(pattern: RegExp) {
	return (text: string) => Option.isSome(String.match(text, pattern))
}

export function isFunction(node: ESTree.Node): node is FunctionNode {
	return Array.contains(['ArrowFunctionExpression', 'FunctionDeclaration', 'FunctionExpression'], node.type)
}

function isNode(value: unknown): value is ESTree.Node {
	return Predicate.hasProperty(value, 'type') && Predicate.isString(value.type)
}

export function childNodes(context: Context, node: ESTree.Node) {
	return pipe(
		context.sourceCode.visitorKeys[node.type] ?? [],
		Array.flatMap(key => (Predicate.hasProperty(node, key) ? Array.ensure(node[key]) : [])),
		Array.filter(isNode)
	)
}

// The words a name, a string literal, a template or a template's part writes, each hole as `·`; empty for anything else.
export function textOf(node: Slot): string {
	if (Predicate.isNullish(node)) return ''
	if (node.type === 'Identifier') return node.name
	if (node.type === 'Literal') return Predicate.isString(node.value) ? node.value : ''
	if (node.type === 'TemplateElement') return node.value.cooked ?? node.value.raw
	return node.type === 'TemplateLiteral' ? pipe(node.quasis, Array.map(textOf), Array.join('·')) : ''
}

// The key a member, a property or a declared field is reached by, when it is written out; otherwise empty.
export function propertyName(node: ESTree.Node) {
	const key = Predicate.hasProperty(node, 'key') ? node.key : undefined
	const named = node.type === 'MemberExpression' ? node.property : key
	if (!isNode(named)) return ''
	if (named.type === 'Identifier' && Predicate.hasProperty(node, 'computed') && node.computed) return ''
	return textOf(named)
}

// The nodes below a node, itself included, that run with it: a nested function's body runs later, so it is left out.
export function running(context: Context, node: ESTree.Node): ESTree.Node[] {
	return [node, ...(isFunction(node) ? [] : Array.flatMap(childNodes(context, node), child => running(context, child)))]
}

// Whether one of the nodes is this very node; Effect's own tests compare the fields of a node instead.
export function among(nodes: readonly ESTree.Node[], node: Slot) {
	return Array.some(nodes, other => other === node)
}

export function lastOf<A>(items: readonly A[]) {
	return Option.getOrUndefined(Array.last(items))
}

// Whether running a node waits for an effect or a promise.
export function suspends(context: Context, node: ESTree.Node) {
	return Array.some(running(context, node), part => matches(/^(?:Await|Yield)Expression$/u)(part.type))
}

// Every node below a node, itself included.
export function within(context: Context, node: ESTree.Node): ESTree.Node[] {
	return [node, ...Array.flatMap(childNodes(context, node), child => within(context, child))]
}

// The nodes around a node, the nearest first.
export function ancestors(node: ESTree.Node): ESTree.Node[] {
	return Predicate.isNullish(node.parent) ? [] : [node.parent, ...ancestors(node.parent)]
}

function variableIn(scope: Scope, name: string): Option.Option<Scope['variables'][number]> {
	return Option.orElse(Option.fromUndefinedOr(scope.set.get(name)), () =>
		Option.flatMap(Option.fromNullOr(scope.upper), upper => variableIn(upper, name))
	)
}

export function variableOf(context: Context, node: ESTree.Node, name = node.type === 'Identifier' ? node.name : '') {
	return Option.getOrUndefined(variableIn(context.sourceCode.getScope(node), name))
}

// The type a name is declared with, as the code writes it, such as `: string[]`; empty without one.
export function writtenType(context: Context, node: ESTree.Node) {
	const [definition] = variableOf(context, node)?.defs ?? []
	const type = definition?.name.typeAnnotation
	return Predicate.isNullish(type) ? '' : context.sourceCode.getText(type)
}

export function readsOf(variable: ReturnType<typeof variableOf>) {
	return pipe(
		variable?.references ?? [],
		Array.filter(reference => reference.isRead()),
		Array.map(Struct.get('identifier'))
	)
}

// What an import names, such as `{name: 'Schema', source: 'effect'}`, for an identifier an import binds.
export function importOf(context: Context, node: ESTree.Node) {
	if (node.type !== 'Identifier') return undefined
	const definition = variableOf(context, node)?.defs[0]
	if (definition?.type !== 'ImportBinding' || definition.parent?.type !== 'ImportDeclaration') return undefined
	return {
		name: definition.node.type === 'ImportSpecifier' ? textOf(definition.node.imported) : definition.name.name,
		source: definition.parent.source.value
	}
}

// The dotted name a node reads, with each call along the way left out: `Schema.Struct`, `Modifier.cases.frame.make`, and `Effect.fn` for `Effect.fn('name')`. A subject that is no name leaves only what is read from it.
export function nameOf(node: Slot): string {
	if (Predicate.isNullish(node)) return ''
	if (node.type === 'Identifier') return node.name
	if (node.type === 'ThisExpression') return 'this'
	if (node.type === 'CallExpression' || node.type === 'NewExpression') return nameOf(node.callee)
	if (node.type === 'TSInstantiationExpression' || node.type === 'ChainExpression') return nameOf(node.expression)
	if (node.type === 'MemberExpression') return `${nameOf(node.object)}.${propertyName(node)}`
	return ''
}

// The name a node's dotted name starts from: the `Effect` of `Effect.map`.
export function rootOf(node: Slot): Slot {
	if (Predicate.isNullish(node)) return undefined
	if (node.type === 'MemberExpression') return rootOf(node.object)
	if (node.type === 'CallExpression' || node.type === 'NewExpression') return rootOf(node.callee)
	if (node.type === 'TSInstantiationExpression' || node.type === 'ChainExpression') return rootOf(node.expression)
	return node.type === 'Identifier' ? node : undefined
}

// The global a node reads, such as `setTimeout` for `window.setTimeout`; empty when the file declares or imports the name itself.
export function globalOf(context: Context, node: Slot) {
	const root = rootOf(node)
	return Predicate.isNotNullish(root) && Array.isArrayNonEmpty(variableOf(context, root)?.defs ?? [])
		? ''
		: String.replace(nameOf(node), /^(?:globalThis|self|window)\./u, '')
}

// The name a node calls, when it is a call: `Effect.map` for `Effect.map(a, b)`.
export function called(node: Slot) {
	return node?.type === 'CallExpression' ? nameOf(node.callee) : ''
}

function declarationOf(context: Context, node: ESTree.Node) {
	// The type that shares a schema's name is no second value.
	const definitions = Array.filter(
		variableOf(context, node)?.defs ?? [],
		definition => !matches(/^TS(?:Interface|TypeAlias)Declaration$/u)(definition.node.type)
	)
	return definitions.length === 1 ? definitions[0]?.node : undefined
}

function isConst(node: Slot): node is ESTree.VariableDeclarator & {init: ESTree.Node} {
	return (
		node?.type === 'VariableDeclarator' &&
		node.parent.type === 'VariableDeclaration' &&
		node.parent.kind === 'const' &&
		node.id.type === 'Identifier' &&
		Predicate.isNotNull(node.init)
	)
}

// A const's value or a function's declaration, through type assertions and other consts; any other node is itself.
export function resolve(context: Context, node: ESTree.Node, seen: readonly ESTree.Node[] = []): ESTree.Node {
	if (
		node.type === 'TSAsExpression' ||
		node.type === 'TSSatisfiesExpression' ||
		node.type === 'TSNonNullExpression' ||
		node.type === 'ParenthesizedExpression'
	) {
		return resolve(context, node.expression, seen)
	}
	if (node.type !== 'Identifier') return node
	const declared = declarationOf(context, node)
	if (declared?.type === 'FunctionDeclaration') return declared
	if (!isConst(declared) || among(seen, declared)) return node
	return resolve(context, declared.init, [...seen, declared])
}

// An object's own properties and those of the objects it spreads, with `complete` false when a spread hides some.
export function spelled(
	context: Context,
	node: Slot,
	seen: readonly ESTree.Node[] = []
): {readonly complete: boolean; readonly properties: readonly Property[]} {
	const found = Predicate.isNullish(node) ? node : resolve(context, node)
	if (found?.type !== 'ObjectExpression' || among(seen, found)) return {complete: false, properties: []}
	const parts = Array.map(found.properties, property =>
		property.type === 'Property'
			? {complete: true, properties: [property]}
			: spelled(context, property.argument, [...seen, found])
	)
	return {
		complete: Array.every(parts, Struct.get('complete')),
		properties: Array.flatMap(parts, Struct.get('properties'))
	}
}

// The value an options object gives a key, the last one written.
export function optionOf(context: Context, node: Slot, name: string) {
	return Array.findLast(spelled(context, node).properties, property => propertyName(property) === name).pipe(
		Option.map(Struct.get('value')),
		Option.getOrUndefined
	)
}

// The expression a function returns, when returning it is all the function does.
export function returned(node: Slot) {
	if (Predicate.isNullish(node) || !isFunction(node) || Predicate.isNull(node.body)) return undefined
	if (node.body.type !== 'BlockStatement') return node.body
	const only = node.body.body.length === 1 ? node.body.body[0] : undefined
	return only?.type === 'ReturnStatement' ? (only.argument ?? undefined) : undefined
}

// A value and the steps a pipe runs it through, for `pipe(value, step, …)` and `value.pipe(step, …)`; none for anything else.
export function pipeline(node: Slot) {
	if (node?.type !== 'CallExpression') return []
	if (node.callee.type === 'Identifier' && node.callee.name === 'pipe') return node.arguments
	return node.callee.type === 'MemberExpression' && propertyName(node.callee) === 'pipe'
		? [node.callee.object, ...node.arguments]
		: []
}

// One operation applied to its data: `Array.filter` with `[keep]` for each of `Array.filter(items, keep)`, `Array.filter(keep)(items)` and `pipe(items, Array.filter(keep))`.
export type Step = {
	readonly args: readonly ESTree.Node[]
	readonly data: Slot
	readonly name: string
	readonly node: ESTree.Node
}

// The operations a call applies one after the other, starting with the one that built its data.
export function steps(node: Slot): readonly Step[] {
	if (node?.type !== 'CallExpression') return []
	const [subject, ...piped] = pipeline(node)
	const first = subject ?? node.arguments[0]
	const before = Array.takeRight(steps(first), 1)
	if (Predicate.isNotUndefined(subject)) {
		return [
			...before,
			...Array.map(piped, (step, index) => ({
				args: step.type === 'CallExpression' ? step.arguments : [],
				data: piped[Number.decrement(index)] ?? subject,
				name: nameOf(step),
				node: step
			}))
		]
	}
	const args =
		node.callee.type === 'CallExpression' && node.arguments.length === 1
			? node.callee.arguments
			: Array.drop(node.arguments, 1)
	return [...before, {args, data: first, name: nameOf(node), node}]
}

// What reads a value next: the following step of its pipe, the call it is the data of, or the node around it.
export function consumer(node: ESTree.Node): ESTree.Node {
	const parent = node.parent ?? node
	const call = parent.type === 'MemberExpression' && propertyName(parent) === 'pipe' ? parent.parent : parent
	const piped = pipeline(call)
	const [, next] = Array.dropWhile(piped, step => step !== node)
	return among(piped, node) ? (next ?? consumer(call)) : parent
}

// The steps, calls and other expressions a value runs through before it is used, the nearest first.
export function consumers(node: ESTree.Node): ESTree.Node[] {
	const next = consumer(node)
	return next.type === 'CallExpression' || next.type === 'MemberExpression' ? [next, ...consumers(next)] : []
}

// Every value a function can return.
export function returnedValues(context: Context, node: FunctionNode) {
	if (node.body?.type !== 'BlockStatement') return Array.fromNullishOr(node.body)
	return Array.flatMap(running(context, node.body), part =>
		part.type === 'ReturnStatement' ? Array.fromNullishOr(part.argument) : []
	)
}

// Whether a node runs in a generator's own body, not in a function nested there.
export function insideGenerator(node: ESTree.Node) {
	const nearest = Option.getOrUndefined(Array.findFirst(ancestors(node), isFunction))
	return nearest?.type === 'FunctionExpression' && nearest.generator
}

export function inside(node: ESTree.Node, outer: ESTree.Node) {
	return node.range[0] >= outer.range[0] && node.range[1] <= outer.range[1]
}

// The whole path a value starts, such as `state.items` for the `state` in it.
export function pathOf(node: ESTree.Node): ESTree.Node {
	return node.parent?.type === 'MemberExpression' && node.parent.object === node ? pathOf(node.parent) : node
}
