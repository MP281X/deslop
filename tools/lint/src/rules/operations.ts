import {Array, Function, Option, Predicate, String, Struct, pipe} from 'effect'

import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {
	among,
	ancestors,
	called,
	insideGenerator,
	isFunction,
	lastOf,
	matches,
	nameOf,
	pipeline,
	resolve,
	returned,
	running,
	steps,
	textOf,
	variableOf,
	within
} from '#lib/node.ts'
import type {Slot} from '#lib/node.ts'
import {rule} from '#lib/rule.ts'
import type {FindingOptions} from '#lib/rule.ts'

// Two operations, one applied to the other's result, that one operation does at once.
const FUSED = [
	{first: /^Array\.sort(?:By|With)?$/u, next: /^Array\.head(?:NonEmpty)?$/u, use: 'Array.min'},
	{first: /^Array\.filter$/u, next: /^Array\.head$/u, use: 'Array.findFirst'},
	{first: /^Array\.filter$/u, next: /^Array\.is(?:Readonly)?Array(?:Non)?Empty$/u, use: 'Array.some'},
	{first: /^Array\.map$/u, next: /^Array\.flatten$/u, use: 'Array.flatMap'},
	{first: /^Option\.map$/u, next: /^Option\.flatten$/u, use: 'Option.flatMap'}
]
// The two halves a concatenation joins: `a + b`, or a template that is only `${a}${b}`.
const HALVES = ':matches(BinaryExpression[operator="+"], TemplateLiteral[expressions.length=2])'

// A callback written where an operation takes it, by the operation's module and name.
function callback(module: string, name: string) {
	return `CallExpression[callee.object.name=/^(?:${module})$/][callee.property.name=/^(?:${name})$/] > ArrowFunctionExpression`
}

// Whether an operation has its data, in the same call or from the pipe it is a step of, so its callback's type is known.
function hasData(call: Slot) {
	return (
		call?.type === 'CallExpression' && (call.arguments.length > 1 || among(Array.drop(pipeline(call.parent), 1), call))
	)
}

function firstParameter(node: Slot) {
	const parameter = Predicate.isNotNullish(node) && isFunction(node) ? node.params[0] : undefined
	return parameter?.type === 'Identifier' ? parameter : undefined
}

function fused(node: ESTree.Node) {
	return pipe(
		steps(node),
		Array.window(2),
		Array.findFirst(pair =>
			Array.findFirst(FUSED, shape => shape.first.test(pair[0].name) && shape.next.test(pair[1].name))
		)
	)
}

// `total + amount`, with an amount that never reads the total.
function adds(context: Context, sum: Slot, total: string) {
	if (sum?.type !== 'BinaryExpression' || sum.operator !== '+') return false
	const amounts = Array.filter([sum.left, sum.right], side => nameOf(side) !== total)
	return amounts.length === 1 && !Array.some(within(context, amounts[0] ?? sum), part => nameOf(part) === total)
}

// The items a filter reads and its test, a leading `!` told apart, written the same way for a callback and a named predicate.
function filterOf(context: Context, node: ESTree.CallExpression) {
	const predicate = lastOf(node.arguments)
	const items = Option.getOrUndefined(
		Array.findFirst([...steps(node.parent), ...steps(node)], step => step.node === node)
	)?.data
	if (called(node) !== 'Array.filter' || Predicate.isNullish(items) || Predicate.isUndefined(predicate)) {
		return undefined
	}
	const name = firstParameter(predicate)?.name ?? ''
	const body = context.sourceCode.getText(returned(predicate) ?? predicate)
	const test = pipe(
		body,
		String.replace(/^!/u, ''),
		String.replace(new RegExp(`\\(${name}\\)$`, 'u'), ''),
		String.replace(new RegExp(`^${name}\\.(\\w+)$`, 'u'), "Struct.get('$1')")
	)
	return {items: context.sourceCode.getText(items), negative: String.startsWith(body, '!'), test}
}

function oppositeFilter(context: Context, node: ESTree.CallExpression) {
	const own = filterOf(context, node)
	const body = pipe(
		ancestors(node),
		Array.takeWhile(around => !isFunction(around)),
		Array.last,
		Option.getOrElse(() => node)
	)
	return (
		Predicate.isNotUndefined(own) &&
		Array.some(running(context, body), other => {
			const found =
				other.type === 'CallExpression' && other.range[0] < node.range[0] ? filterOf(context, other) : undefined
			return found?.items === own.items && found.test === own.test && found.negative !== own.negative
		})
	)
}

// Whether a test holds only while an Option is Some, or without `some` only while it is None.
function tests(context: Context, test: ESTree.Node, option: string, options: {readonly some: boolean}): boolean {
	if (test.type === 'UnaryExpression' && test.operator === '!') {
		return tests(context, test.argument, option, {some: !options.some})
	}
	const operator = options.some ? '&&' : '||'
	if (test.type === 'LogicalExpression' && test.operator === operator) {
		return Array.some([test.left, test.right], side => tests(context, side, option, options))
	}
	return (
		test.type === 'CallExpression' &&
		matches(options.some ? /^Option\.(?:contains|exists|isSome)$/u : /^Option\.isNone$/u)(called(test)) &&
		Predicate.isNotUndefined(test.arguments[0]) &&
		context.sourceCode.getText(test.arguments[0]) === option
	)
}

function exits(node: ESTree.Statement): boolean {
	return node.type === 'BlockStatement'
		? Array.some(node.body, exits)
		: matches(/^(?:Continue|Return|Throw)Statement$/u)(node.type)
}

function priorExit(context: Context, node: ESTree.Node, option: string) {
	return (
		(node.parent?.type === 'BlockStatement' || node.parent?.type === 'Program') &&
		pipe(
			node.parent.body,
			Array.takeWhile(statement => statement !== node),
			Array.some(
				statement =>
					statement.type === 'IfStatement' &&
					exits(statement.consequent) &&
					tests(context, statement.test, option, {some: false})
			)
		)
	)
}

// Whether the code around a node already knows an Option is Some: a branch, a side of `&&` or `||`, or an earlier exit.
function guarded(context: Context, node: ESTree.Node, option: string): boolean {
	if (Predicate.isNullish(node.parent) || node.parent.type === 'FunctionDeclaration') return false
	return (
		((node.parent.type === 'IfStatement' || node.parent.type === 'ConditionalExpression') &&
		node.parent.consequent === node
			? tests(context, node.parent.test, option, {some: true})
			: node.parent.type === 'LogicalExpression' &&
				node.parent.right === node &&
				tests(context, node.parent.left, option, {some: node.parent.operator === '&&'})) ||
		priorExit(context, node, option) ||
		guarded(context, node.parent, option)
	)
}

function halves(node: ESTree.Node) {
	if (node.type === 'BinaryExpression') return [node.left, node.right]
	return node.type === 'TemplateLiteral' && Array.every(node.quasis, quasi => String.isEmpty(quasi.value.raw))
		? node.expressions
		: []
}

const LENGTH_TEST = matches(/^(?:!== 0|< 1|<= 0|=== 0|> 0|>= 1)$/u)

function lengthTest(node: Slot) {
	return (
		node?.type === 'BinaryExpression' &&
		node.right.type === 'Literal' &&
		LENGTH_TEST(`${node.operator} ${node.right.raw}`)
	)
}

function use(selector: string, call: string, shape: string, options: Pick<FindingOptions, 'when'> = {}) {
	return {message: `Use ${call} instead of ${shape}.`, selector, ...options}
}

export const libraryOperation = rule([
	{
		message: node =>
			`Use ${Option.match(fused(node), {onNone: Function.constant(''), onSome: Struct.get('use')})} for the two operations at once.`,
		selector: 'CallExpression',
		when: node => Option.isSome(fused(node))
	},
	{
		message:
			'Use Predicate.isNull, isUndefined or, for both, isNullish (isNotNull, isNotUndefined, isNotNullish), and String.isEmpty for empty text; normalize optional or untrusted input at its schema boundary.',
		selector:
			'BinaryExpression[operator=/^[!=]==$/]:matches([left.raw=/^(?:null|\'\'|"")$/], [left.name=/^undefined$/], [right.raw=/^(?:null|\'\'|"")$/], [right.name=/^undefined$/])'
	},
	use(
		'BinaryExpression[operator=/^[+-]$/][right.raw=/^1$/]',
		'Number.increment or Number.decrement',
		'adding or subtracting one'
	),
	use(
		'UnaryExpression[operator="typeof"]',
		'the corresponding Predicate guard (isString, isNumber, isBoolean, isFunction, isObject or isUndefined)',
		'typeof',
		{
			// A global that may not exist can only be read this way.
			when: (node, context) =>
				node.type === 'UnaryExpression' &&
				(node.argument.type !== 'Identifier' || Array.isArrayNonEmpty(variableOf(context, node.argument)?.defs ?? []))
		}
	),
	use(
		':function[returnType.typeAnnotation.type="TSTypePredicate"]',
		'Predicate.isDate, isError, isMap, isRegExp, isSet or isUint8Array',
		'a hand-written type guard',
		{
			when: node => {
				const test = returned(node)
				return (
					test?.type === 'BinaryExpression' &&
					test.operator === 'instanceof' &&
					matches(/^(?:Date|Error|Map|RegExp|Set|Uint8Array)$/u)(nameOf(test.right))
				)
			}
		}
	),
	use(
		'BinaryExpression[operator="in"]:not([left.type="PrivateIdentifier"])',
		'Schema decoding or Predicate.hasProperty',
		'an unvalidated property check'
	),
	use(HALVES, 'String.capitalize', 'capitalizing the first character by hand', {
		when: (node, context) => {
			const [first, rest] = halves(node)
			return (
				matches(/\.toUpperCase$/u)(called(first)) &&
				matches(/\.(?:slice|substring)$/u)(called(rest)) &&
				Predicate.isNotUndefined(rest) &&
				matches(/[(,]\s*1\s*\)/u)(context.sourceCode.getText(rest))
			)
		}
	}),
	use(HALVES, 'String.padStart or String.padEnd', 'hand-written padding', {
		when: (node, context) =>
			Array.some(
				halves(node),
				half => matches(/\.repeat$/u)(called(half)) && matches(/ - .*\blength\b/u)(context.sourceCode.getText(half))
			)
	}),
	use(
		'BinaryExpression[left.property.name="length"]',
		'Array.isArrayEmpty, Array.isArrayNonEmpty (isReadonlyArray… for a readonly one), String.isEmpty or String.isNonEmpty',
		'comparing a length with zero',
		{
			when: node =>
				lengthTest(node) &&
				node.type === 'BinaryExpression' &&
				called(node.left.type === 'MemberExpression' ? node.left.object : node.left) !== 'Array.filter'
		}
	),
	use(
		'MemberExpression[property.name="length"][object.callee.object.name="Array"][object.callee.property.name="filter"][object.arguments.length=2]',
		'Array.countBy, or Array.some for a comparison with zero,',
		'building a filtered array that is not consumed'
	),
	use(
		'MemberExpression[computed=true][property.value=0][object.callee.object.name="Array"][object.callee.property.name=/^(?:filter|sort(?:By|With)?)$/]',
		'Array.findFirst or Array.min',
		'filtering or sorting every item to read the first'
	),
	use(
		':matches(MemberExpression[property.name="value"], CallExpression)',
		'Option.match, Option.map or Option.getOrElse',
		'unwrapping an Option after a guard',
		{
			when: (node, context) => {
				// A generator returns early on None and reads `.value`, which option-early-return asks for.
				if (node.type === 'MemberExpression') {
					return !insideGenerator(node) && guarded(context, node, context.sourceCode.getText(node.object))
				}
				return Array.some(
					steps(node),
					step =>
						step.name === 'Option.getOrThrow' &&
						Predicate.isNotNullish(step.data) &&
						guarded(context, node, context.sourceCode.getText(step.data))
				)
			}
		}
	),
	use(
		`${callback('Array', 'reduce')}[params.length=2]`,
		'Number.sumAll of mapped amounts',
		'adding them in a reduce from 0',
		{
			when: (node, context) => {
				const seed =
					node.parent?.type === 'CallExpression' ? lastOf(Array.dropRight(node.parent.arguments, 1)) : undefined
				const sum = returned(node)
				return (
					seed?.type === 'Literal' &&
					seed.value === 0 &&
					sum?.type === 'BinaryExpression' &&
					// A literal amount is a count, which a length says instead.
					sum.left.type !== 'Literal' &&
					sum.right.type !== 'Literal' &&
					adds(context, sum, textOf(firstParameter(node)))
				)
			}
		}
	),
	use(
		`${callback('Array', 'reduce')}[params.length=2]`,
		'pipe(items, Array.prepend(seed), Array.max(Order.Number)) for finite numbers',
		'a maximum by hand',
		{
			when: node => {
				const max = returned(node)
				return (
					isFunction(node) &&
					max?.type === 'CallExpression' &&
					matches(/^(?:Math|Number)\.max$/u)(called(max)) &&
					Array.every(node.params, parameter =>
						Array.some(
							max.arguments,
							argument => nameOf(argument) === textOf(parameter.type === 'Identifier' ? parameter : undefined)
						)
					)
				)
			}
		}
	),
	use(
		callback('MutableRef', 'update'),
		'Number.sumAll of mapped amounts, or Array.countBy',
		'a running total in a MutableRef',
		{
			when: (node, context) => {
				const total = node.parent?.type === 'CallExpression' ? node.parent.arguments[0] : undefined
				const made = Predicate.isUndefined(total) ? undefined : resolve(context, total)
				const [loop, call] = pipe(
					ancestors(node),
					Array.drop(1),
					Array.dropWhile(
						around =>
							around.type === 'ExpressionStatement' || (around.type === 'BlockStatement' && around.body.length === 1)
					)
				)
				return (
					made?.type === 'CallExpression' &&
					context.sourceCode.getText(made) === 'MutableRef.make(0)' &&
					adds(context, returned(node), textOf(firstParameter(node))) &&
					(loop?.type === 'ForOfStatement' || matches(/\.forEach$/u)(called(call)))
				)
			}
		}
	),
	use(
		'CallExpression[callee.object.name="Array"][callee.property.name="filter"]',
		'Array.partition(items, Filter.fromPredicate(predicate)) and read its [passes, failures] pair',
		'two opposite filters over the same items',
		{when: (node, context) => node.type === 'CallExpression' && oppositeFilter(context, node)}
	),
	use(
		'CallExpression[callee.object.name="Record"][callee.property.name="fromEntries"]',
		'Record.fromIterableWith',
		'mapping entries before building a record',
		{
			when: node => {
				const mapped = lastOf(Array.dropRight(steps(node), 1))
				const mapper = lastOf(mapped?.args ?? [])
				return mapped?.name === 'Array.map' && mapper?.type === 'ArrowFunctionExpression' && mapper.params.length <= 1
			}
		}
	),
	use(
		`${callback('Option', 'flatMap')} > CallExpression.body[callee.object.name="Option"][callee.property.name="fromNullishOr"]`,
		'Option.flatMapNullishOr',
		'Option.flatMap into Option.fromNullishOr'
	),
	use(
		`:matches(${callback('Array', 'flatMap')} > ArrayExpression.body[elements.length=1]:not(:has(> SpreadElement)), ${callback('Option', 'flatMap')} > CallExpression.body[callee.object.name="Option"][callee.property.name="some"], ${callback('Result', 'flatMap')} > CallExpression.body[callee.object.name="Result"][callee.property.name="succeed"])`,
		'map',
		'a flatMap that returns one wrapped value'
	),
	use(
		`${callback('Record', 'fromIterableWith')}[params.length=1]`,
		'Record.fromIterableBy',
		'pairing each item with its own key',
		{
			when: (node, context) => {
				const body = returned(node)
				const pair = Predicate.isUndefined(body) ? undefined : resolve(context, body)
				return (
					pair?.type === 'ArrayExpression' &&
					pair.elements.length === 2 &&
					nameOf(pair.elements[1]) === textOf(firstParameter(node))
				)
			}
		}
	),
	use(
		`:matches(${callback('Array', 'countBy|every|filter|findFirst|findLast|flatMap|groupBy|map|some|sortWith')}, ${callback('Effect|Option|Record|Result|Stream', 'map')}, ${callback('Option', 'exists|filter|flatMap|flatMapNullishOr')}, ${callback('Record', 'fromIterableBy')}, ${callback('Result', 'flatMap')})[params.length=1]:not(ClassBody *) > MemberExpression.body[computed=false]:not([property.name="length"])`,
		'Struct.get',
		'a callback that reads one field',
		{
			when: node => {
				const parameter = firstParameter(node.parent)
				return (
					node.type === 'MemberExpression' &&
					node.object.type === 'Identifier' &&
					node.object.name === parameter?.name &&
					hasData(node.parent.parent) &&
					Predicate.isNullish(parameter.typeAnnotation)
				)
			}
		}
	),
	use(
		'CallExpression[callee.object.name="Array"][callee.property.name="sort"] > CallExpression[callee.object.name="Order"][callee.property.name="mapInput"][arguments.length=2]',
		'Array.sortWith',
		'sorting by Order.mapInput',
		{when: node => hasData(node.parent)}
	),
	use(
		':matches(ArrowFunctionExpression > .body, ReturnStatement > .argument)[type="TSAsExpression"][typeAnnotation.typeName.name="const"][expression.elements.length>1]',
		'Tuple.make',
		'an array literal cast as const',
		{
			when: node =>
				node.type === 'TSAsExpression' &&
				node.expression.type === 'ArrayExpression' &&
				!Array.some(node.expression.elements, element => element?.type === 'SpreadElement')
		}
	)
])
