import {Array, Option, Predicate, String, Struct, pipe} from 'effect'

import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {
	among,
	ancestors,
	called,
	importOf,
	inside,
	isFunction,
	lastOf,
	matches,
	nameOf,
	pathOf,
	propertyName,
	readsOf,
	resolve,
	returned,
	steps,
	variableOf,
	writtenType
} from '#lib/node.ts'
import type {Slot} from '#lib/node.ts'
import {rule, visitRule} from '#lib/rule.ts'

const COLLECT =
	'Build the collection with Array.map, filterMap, flatMap, partition or Record.fromEntries; use Array.mapAccum when an item depends on earlier items, and Effect.forEach for effectful work.'

// Where a fold's callback copies the collection it carries: spread into a new one, or appended to by an operation that copies.
function copies(read: ESTree.Node) {
	const value = pathOf(read)
	const holder = value.parent?.parent
	if (value.parent?.type === 'SpreadElement') {
		const keyed =
			holder?.type === 'ObjectExpression' &&
			Array.some(
				holder.properties,
				property => property.type === 'Property' && property.computed && property.key.type !== 'Literal'
			)
		return holder?.type === 'ArrayExpression' || keyed ? [holder] : []
	}
	return pipe(
		ancestors(value),
		Array.take(2),
		Array.filter(call =>
			Array.some(
				steps(call),
				step =>
					// `Array.append(all)` alone waits for its data.
					(Array.isReadonlyArrayNonEmpty(step.args) || step.node !== call) &&
					matches(/^(?:Array\.(?:append|appendAll|prepend|prependAll|union)|Record\.set)$/u)(step.name) &&
					(step.data === value || (matches(/(?:All|union)$/u)(step.name) && among(step.args, value)))
			)
		),
		Array.take(1)
	)
}

export const noAccumulatingCopy = visitRule(context => ({
	'CallExpression[callee.object.name=/^(?:Array|Effect|Record)$/][callee.property.name=/^(?:mapAccum|reduce|reduceRight|scan|scanRight)$/]':
		(node: ESTree.CallExpression) => {
			const callback = lastOf(node.arguments)
			const fold = Predicate.isUndefined(callback) ? callback : resolve(context, callback)
			const [carried] = Predicate.isNotNullish(fold) && isFunction(fold) ? fold.params : []
			if (carried?.type !== 'Identifier') return
			const sites = Array.flatMap(readsOf(variableOf(context, carried)), read => copies(read))
			for (const site of Array.dedupeWith(sites, (one, other) => one === other)) {
				context.report({
					message:
						'Build with Array.map, filterMap, flatMap, groupBy, Record.fromEntries or Array.mapAccum instead of copying an accumulator on every item.',
					node: site
				})
			}
		}
}))

function isCollector(context: Context, collector: Slot) {
	if (collector?.type !== 'Identifier') return false
	const definition = variableOf(context, collector)?.defs[0]
	if (Predicate.isUndefined(definition)) return false
	const made = definition.node.type === 'VariableDeclarator' ? definition.node.init : undefined
	return (
		definition.type === 'Parameter' ||
		matches(/^(?:Array|Object)Expression$/u)(made?.type ?? '') ||
		matches(/\.(?:empty|make)$/u)(called(made))
	)
}

// Whether a loop writes into a collection made in this file: an array, object or mutable collection, or a parameter.
function collects(context: Context, collector: Slot, node: ESTree.Node) {
	return (
		isCollector(context, collector) &&
		Array.some(
			ancestors(node),
			around =>
				matches(/^(?:DoWhile|For|ForIn|ForOf|While)Statement$/u)(around.type) || called(around) === 'Array.forEach'
		)
	)
}

export const noCollectingLoop = rule([
	{
		message: COLLECT,
		selector: 'AssignmentExpression[left.computed=true]',
		when: (node, context) =>
			node.type === 'AssignmentExpression' &&
			node.left.type === 'MemberExpression' &&
			collects(context, node.left.object, node)
	},
	{
		message: COLLECT,
		selector: 'CallExpression[callee.property.name=/^(?:push|splice|unshift)$/]',
		when: (node, context) =>
			node.type === 'CallExpression' &&
			node.callee.type === 'MemberExpression' &&
			collects(context, node.callee.object, node)
	},
	{
		message: COLLECT,
		selector:
			'CallExpression[callee.object.name=/^MutableHashMap|MutableHashSet|MutableList$/][callee.property.name=/^(?:add|append|prepend|set)$/]',
		when: (node, context) => node.type === 'CallExpression' && collects(context, node.arguments[0], node)
	}
])

// What a chain of members and calls starts from, and whether a call lies along it.
function chainOf(node: ESTree.Node): {readonly root: ESTree.Node; readonly throughCall: boolean} {
	if (node.type === 'MemberExpression') return chainOf(node.object)
	return node.type === 'CallExpression'
		? {root: chainOf(node.callee).root, throughCall: true}
		: {root: node, throughCall: false}
}

// `yield* Groups` binds an Effect service, whose methods are its own; a service is a class, so its name is capitalized.
function isService(node: Slot) {
	return node?.type === 'YieldExpression' && node.delegate && matches(/(?:^|\.)[A-Z][^.]*$/u)(nameOf(node.argument))
}

function serviceOrGlobal(context: Context, chain: ReturnType<typeof chainOf>) {
	const definition = variableOf(context, chain.root)?.defs[0]
	if (chain.root.type !== 'Identifier' || chain.throughCall) return false
	if (definition?.node.type === 'VariableDeclarator') return isService(definition.node.init)
	return Predicate.isUndefined(definition) && matches(/^(?!(?:Object|Promise|RegExp)$)[A-Z]/u)(chain.root.name)
}

// Whether a method belongs to its receiver and is no native array, string or promise method: a service's, another package's, a global class's such as Buffer, or one its written type declares.
function ownsMethod(context: Context, receiver: ESTree.Node, method: string) {
	const chain = chainOf(receiver)
	const type = writtenType(context, receiver)
	const source = importOf(context, chain.root)?.source
	if (
		isService(chain.root) ||
		matches(/^:\s*(?<name>\w+)\.\k<name>$/u)(type) ||
		matches(new RegExp(`\\{[^}]*\\b${method}\\??[:(]`, 'u'))(type)
	) {
		return true
	}
	if (Predicate.isNotUndefined(source)) {
		return (
			!matches(/^[.#~/]|^@\//u)(source) && !(chain.throughCall && matches(/^(?:effect(?:\/|$)|@effect\/)/u)(source))
		)
	}
	return serviceOrGlobal(context, chain)
}

function fromStringList(context: Context, receiver: ESTree.Node) {
	const binding = variableOf(context, receiver)?.defs[0]?.node
	return (
		binding?.type === 'VariableDeclarator' &&
		binding.id.type === 'ArrayPattern' &&
		Predicate.isNotNull(binding.init) &&
		matches(/^:\s*(?:readonly )?string\[\]$/u)(writtenType(context, binding.init))
	)
}

// tsgo has the receiver type for strings. Array.slice, Array.at and Array.includes still need a finding.
function stringReceiver(context: Context, receiver: ESTree.Node) {
	const value = resolve(context, receiver)
	if (value.type === 'MemberExpression' && value.property.type === 'Identifier' && !value.computed) {
		const declared = writtenType(context, value.object)
		return matches(new RegExp(`\\b${value.property.name}\\??\\s*:\\s*string\\s*[;,}]`, 'u'))(declared)
	}
	if (value.type === 'CallExpression') return matches(/\.(?:join|toLowerCase|toUpperCase|trim|charAt)$/u)(called(value))
	const type = writtenType(context, receiver)
	return (
		fromStringList(context, receiver) ||
		value.type === 'TemplateLiteral' ||
		(value.type === 'Literal' && Predicate.isString(value.value)) ||
		matches(/^:\s*(?=.*\bstring\b)(?:string|null|undefined)(?:\s*\|\s*(?:string|null|undefined))*$/u)(type)
	)
}

export const noNativeMethodCall = rule([
	{
		// The compiler's preferEffectArray and preferEffectString own string methods and array methods such as map. `Object.keys(record)` belongs to prefer-effect-record; only an argument-free `.keys()` is a native iterator.
		message: node =>
			`Use the function of Effect's Array, String, Record or HashMap instead of the native .${node.type === 'CallExpression' ? propertyName(node.callee) : ''}(), and Effect.tryPromise with Effect.map, catchTag or ensuring for a promise's then, catch or finally; a third-party object's own method stays, with an inline disable naming it.`,
		selector:
			'CallExpression[callee.property.name=/^(?:at|catch|concat|fill|finally|flat|includes|indexOf|lastIndexOf|pop|push|reverse|shift|slice|sort|splice|then|toSpliced|unshift|with)$/], CallExpression[callee.property.name=/^(?:entries|keys|values)$/][arguments.length=0]',
		when: (node, context) =>
			node.type === 'CallExpression' &&
			node.callee.type === 'MemberExpression' &&
			!stringReceiver(context, node.callee.object) &&
			!ownsMethod(context, node.callee.object, propertyName(node.callee)) &&
			!(propertyName(node.callee) !== 'sort' && collects(context, node.callee.object, node))
	},
	{
		message: 'Match with String.match, which returns an Option, instead of a native RegExp method.',
		selector:
			'CallExpression[callee.property.name=/^(?:exec|test)$/]:matches([callee.object.regex], [callee.object.callee.name="RegExp"])',
		// String.match returns every match of a global pattern, unlike exec.
		when: (node, context) =>
			node.type === 'CallExpression' &&
			node.callee.type === 'MemberExpression' &&
			!(
				propertyName(node.callee) === 'exec' &&
				matches(/(?:\/|['"])[a-z]*g[a-z]*['"]?\)?$/u)(context.sourceCode.getText(node.callee.object))
			)
	}
])

const SEARCH = matches(
	/(?:^Array)?\.(?:every|filter|find|findFirst|findFirstIndex|findFirstWithIndex|findIndex|findLast|findLastIndex|some)$/u
)
const ITERATION = matches(
	/\.(?:every|filter|filterMap|find|findFirst|findIndex|findLast|flatMap|forEach|groupBy|map|mapAccum|partition|reduce|reduceRight|scan|scanRight|some)$/u
)

// An operation of Effect's Array, or an array's own method, which no imported module has.
function overArray(context: Context, call: Slot) {
	return (
		call?.type === 'CallExpression' &&
		call.callee.type === 'MemberExpression' &&
		(matches(/^Array\./u)(called(call)) || Predicate.isUndefined(importOf(context, call.callee.object)))
	)
}

// `item => item.key === outer.key`, with `item` the search's own parameter: the other side, which every item is compared with.
function keyOf(search: Slot) {
	const test = returned(search)
	const parameter =
		Predicate.isNotNullish(search) && isFunction(search) && search.params.length === 1 ? search.params[0] : undefined
	if (parameter?.type !== 'Identifier' || test?.type !== 'BinaryExpression' || !matches(/^===?$/u)(test.operator)) {
		return undefined
	}
	const others = Array.filter(
		[test.left, test.right],
		side => !String.startsWith(`${nameOf(side)}.`, `${parameter.name}.`)
	)
	return others.length === 1 ? others[0] : undefined
}

// The collection a call searches and the value it looks for: by an equality key, or by membership.
function searchOf(context: Context, node: ESTree.CallExpression) {
	const none = {collection: undefined, key: undefined}
	const step = lastOf(steps(node))
	if (Predicate.isUndefined(step)) return none
	if (step.name === 'Array.contains') return {collection: step.data, key: step.args[0]}
	if (matches(/^Array\./u)(step.name)) {
		return {collection: SEARCH(step.name) ? step.data : undefined, key: keyOf(step.args[0])}
	}
	if (node.callee.type !== 'MemberExpression' || !overArray(context, node)) return none
	if (SEARCH(called(node))) return {collection: node.callee.object, key: keyOf(node.arguments[0])}
	// A string has these too, so only a collection typed as an array counts.
	return matches(/^:\s*(?:readonly .*\[\]|.*\[\]|(?:Readonly)?Array<.*>)$/u)(
		writtenType(context, node.callee.object)
	) && matches(/\.(?:includes|indexOf|lastIndexOf)$/u)(called(node))
		? {collection: node.callee.object, key: node.arguments[0]}
		: none
}

function sourceOf(context: Context, key: ESTree.Node) {
	return variableOf(context, key, String.replace(nameOf(key), /\..*$/u, ''))
}

function iteration(context: Context, node: ESTree.Node) {
	return isFunction(node) && overArray(context, node.parent) && ITERATION(called(node.parent))
}

// The code that runs once per item and names the item: a loop, or a callback an array operation calls for each.
function perItem(context: Context, key: ESTree.Node) {
	const definition = sourceOf(context, key)?.defs[0]
	if (definition?.type === 'Parameter') {
		return iteration(context, definition.node) ? definition.node : undefined
	}
	const loop = definition?.type === 'Variable' ? definition.parent?.parent : undefined
	return loop?.type === 'ForOfStatement' ? loop : undefined
}

// The items a loop walks. Comparing them with each other is pairwise work, left to review.
function walked(loop: ESTree.Node) {
	if (loop.type === 'ForOfStatement') return loop.right
	return pipe(
		[...steps(loop.parent?.parent), ...steps(loop.parent)],
		Array.findFirst(step => among(step.args, loop)),
		Option.match({
			onNone: () =>
				loop.parent?.type === 'CallExpression' && loop.parent.callee.type === 'MemberExpression'
					? loop.parent.callee.object
					: undefined,
			onSome: Struct.get('data')
		})
	)
}

function indexable(context: Context, collection: ESTree.Node, loop: ESTree.Node) {
	const source = sourceOf(context, collection)
	const made = resolve(context, collection)
	return (
		// A list a call makes, such as `valueOf(read)`, has no name to index before the loop.
		matches(/^(?:Identifier|MemberExpression)$/u)(collection.type) &&
		// An array written out in the code is a small table, cheaper to search than to index.
		!(made.type === 'ArrayExpression' && Array.every(made.elements, element => element?.type !== 'SpreadElement')) &&
		Predicate.isNotUndefined(source) &&
		Array.isArrayNonEmpty(source.defs) &&
		!Array.some(source.defs, definition => inside(definition.name, loop)) &&
		!Array.some(source.references, reference => reference.isWrite() && inside(reference.identifier, loop))
	)
}

export const noRepeatedSearch = rule([
	{
		message:
			'Index the collection once before the loop (a HashSet, Array.groupBy, Record.fromEntries or a HashMap) instead of searching it for each item.',
		selector: 'CallExpression',
		when: (node, context) => {
			if (node.type !== 'CallExpression') return false
			const search = searchOf(context, node)
			const loop = Predicate.isNullish(search.key) ? undefined : perItem(context, search.key)
			if (Predicate.isNullish(search.collection) || Predicate.isUndefined(loop) || !inside(node, loop)) return false
			const items = walked(loop)
			return (
				indexable(context, search.collection, loop) &&
				(Predicate.isNullish(items) ||
					context.sourceCode.getText(items) !== context.sourceCode.getText(search.collection))
			)
		}
	}
])
