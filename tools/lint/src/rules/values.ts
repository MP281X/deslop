import {Array, Option, Order, Predicate, String, pipe} from 'effect'

import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {
	among,
	ancestors,
	called,
	childNodes,
	inside,
	isFunction,
	matches,
	nameOf,
	propertyName,
	readsOf,
	suspends,
	textOf,
	variableOf,
	within
} from '#lib/node.ts'
import type {FunctionNode, Slot} from '#lib/node.ts'
import {rule, visitRule} from '#lib/rule.ts'

// Fields compared in the order they are written, which is no order of names.
const COMPARED =
	'CallExpression[callee.object.name=/^(?:Order|Struct)$/][callee.property.name=/^(?:Struct|makeOrder)$/] > ObjectExpression.arguments'
const WHOLE = 'Take the parameter whole (`(input: T) => input.a`) instead of destructuring (`({a}: T) => a`).'

export const valueChoice = rule([
	{
		message: 'Name the inner choice with a const, so that no ternary holds another.',
		// Oxlint owns a nested branch, including a branch wrapped in a type assertion.
		selector: 'ConditionalExpression ConditionalExpression',
		when: node => {
			const between = Array.takeWhile(ancestors(node), around => !isFunction(around))
			const outer = Option.getOrUndefined(
				Array.findFirst(
					between,
					around =>
						!matches(
							/^(?:TSAsExpression|TSSatisfiesExpression|TSNonNullExpression|TSTypeAssertion|ParenthesizedExpression)$/u
						)(around.type)
				)
			)
			if (outer?.type === 'ConditionalExpression') return inside(node, outer.test)
			return Array.some(between, around => around.type === 'ConditionalExpression')
		}
	},
	{
		message: 'Declare each function with its own name, then choose between the names.',
		selector:
			'ConditionalExpression > :matches(ArrowFunctionExpression, FunctionExpression)[body.type="BlockStatement"]'
	},
	{
		message: 'Choose the Effect or Promise with the ternary, then yield or await the choice once.',
		selector: 'ConditionalExpression > :matches(AwaitExpression, YieldExpression):not(.test)'
	},
	{
		message: 'A ternary chooses a value; choose an action with `if (condition) return …`.',
		selector:
			'ConditionalExpression > :matches(AssignmentExpression, SequenceExpression, UpdateExpression, UnaryExpression[operator=/^(?:delete|void)$/]):not(.test)'
	}
])

// Alphabetical, with a run of digits as one number, then symbols, digits, capitals and small letters.
const NATURAL = Order.mapInput(Order.String, (key: string) =>
	pipe(
		key,
		String.replaceAll('_', '/'),
		String.split(/(?<digits>\d+)/u),
		Array.map(part => (matches(/^\d/u)(part) ? String.padStart(part, 16, '0') : part)),
		Array.join('')
	)
)

// The built-in eslint/sort-keys would also rewrite the object, and so run its calls in another order.
export const sortKeys = visitRule(context => ({
	[`:matches(ObjectExpression:not(${COMPARED}), TSInterfaceBody, TSTypeLiteral)`]: (node: ESTree.Node) => {
		// A spread, a computed key, or an index or call signature keeps its place; the keys on each side of it sort on their own.
		pipe(
			childNodes(context, node),
			Array.map(member => ({key: propertyName(member), member})),
			Array.window(2),
			Array.findFirst(
				pair => Array.every(pair, one => String.isNonEmpty(one.key)) && NATURAL(pair[0].key, pair[1].key) > 0
			),
			Option.map(pair => {
				context.report({
					message: `Sort the keys alphabetically: move '${pair[1].key}' above '${pair[0].key}'. First bind any value whose call must keep its turn.`,
					node: pair[1].member
				})
			})
		)
	},
	'ObjectExpression[properties.length>1]': (node: ESTree.ObjectExpression) => {
		if (Array.countBy(node.properties, property => suspends(context, property)) > 1) {
			context.report({
				message:
					'Bind each yield or await in execution order before constructing the object. Sorting keys can reorder those operations.',
				node
			})
		}
	},
	[`${COMPARED}[properties.length>1]`]: (node: ESTree.Node) => {
		context.report({
			message:
				'Compare by several fields with Order.combine, which states their order; these keys are compared in the order they are sorted.',
			node
		})
	}
}))

// The body of a function Effect.fn or Effect.fnUntraced defines, which is our own function like any other.
function effectBody(node: FunctionNode) {
	return (
		matches(/^Effect\.fn(?:Untraced)?$/u)(called(node.parent)) &&
		node.parent.type === 'CallExpression' &&
		node.parent.callee !== node
	)
}

// A callback passed inline as an argument or a property takes the parameters its target's type declares.
function isCallback(node: ESTree.Node): boolean {
	if (!isFunction(node) || node.type === 'FunctionDeclaration') return false
	if (node.parent.type === 'Property') return !node.parent.method
	if (node.parent.type === 'CallExpression') return among(node.parent.arguments, node) && !effectBody(node)
	return node.parent.type === 'ArrowFunctionExpression' && isCallback(node.parent)
}

const FLAG = matches(/^:\s*\(?(?:boolean|false|true)(?:\s*\|\s*(?:Absent|boolean|false|null|true|undefined))*\)?$/u)

export const noBooleanParameter = rule([
	{
		message: 'Move this flag into a named key of an options object (`{open}`), so no call passes a bare true or false.',
		selector: ':matches(:function, TSDeclareFunction) > .params',
		when: (node, context) => {
			const parameter = node.type === 'TSParameterProperty' ? node.parameter : node
			const binding = parameter.type === 'AssignmentPattern' ? parameter.left : parameter
			const type = binding.type === 'Identifier' ? binding.typeAnnotation : undefined
			return (
				!(Predicate.isNotNullish(node.parent) && isCallback(node.parent)) &&
				((Predicate.isNotNullish(type) && FLAG(context.sourceCode.getText(type))) ||
					(parameter.type === 'AssignmentPattern' &&
						parameter.right.type === 'Literal' &&
						Predicate.isBoolean(parameter.right.value)))
			)
		}
	}
])

function wrappedType(context: Context, type: ESTree.Node) {
	if (type.type === 'TSTypeOperator' || type.type === 'TSParenthesizedType') return type.typeAnnotation
	const alias = type.type === 'TSTypeReference' ? variableOf(context, type.typeName)?.defs[0]?.node : undefined
	return alias?.type === 'TSTypeAliasDeclaration' ? alias.typeAnnotation : undefined
}

// A tuple whose every element has a name, spelled out or through a type alias, reads as well by position as an object.
function namesElements(context: Context, type: Slot, seen: readonly ESTree.Node[] = []): boolean {
	if (Predicate.isNullish(type) || among(seen, type)) return false
	if (type.type === 'TSTupleType') {
		return (
			Array.isArrayNonEmpty(type.elementTypes) &&
			Array.every(type.elementTypes, one => one.type === 'TSNamedTupleMember')
		)
	}
	return namesElements(context, wrappedType(context, type), [...seen, type])
}

export const noDestructuredParameter = rule([
	{
		message: WHOLE,
		selector: ':function > .params',
		when: (node, context) => {
			const pattern = node.type === 'AssignmentPattern' ? node.left : node
			return (
				pattern.type === 'ObjectPattern' ||
				(pattern.type === 'ArrayPattern' && !namesElements(context, pattern.typeAnnotation?.typeAnnotation))
			)
		}
	},
	{
		message: WHOLE,
		selector:
			':matches(ForInStatement, ForOfStatement) > VariableDeclaration.left:has(> VariableDeclarator:has(> :matches(ArrayPattern, ObjectPattern)))'
	},
	{
		message: 'Read fields directly (`value.a`) instead of destructuring into local names (`const {a} = value`).',
		selector: ':not(ForInStatement, ForOfStatement) > VariableDeclaration > VariableDeclarator > ObjectPattern.id'
	}
])

// How a node checks the value under a name, in words such as `instanceof SocketError`, `Schema.is(NotFoundError)` or `Predicate.isString`; empty when it does not.
function checkOf(context: Context, node: ESTree.Node, name: string) {
	if (node.type === 'BinaryExpression' && node.operator === 'instanceof' && nameOf(node.left) === name) {
		return `instanceof ${nameOf(node.right)}`
	}
	if (node.type === 'UnaryExpression' && node.operator === 'typeof' && nameOf(node.argument) === name) return 'typeof'
	return node.type === 'CallExpression' &&
		Array.some(node.arguments, one => nameOf(one.type === 'LogicalExpression' ? one.left : one) === name)
		? context.sourceCode.getText(node.callee)
		: ''
}

// Our own function types its parameters itself: a declaration without overloads, a named function or the body of Effect.fn.
function ownsParameters(context: Context, node: FunctionNode) {
	if (node.returnType?.typeAnnotation.type === 'TSTypePredicate') return false
	if (node.type !== 'FunctionDeclaration') return node.parent.type === 'VariableDeclarator' || effectBody(node)
	const declared = nameOf(node.id)
	return !Array.some(
		within(context, context.sourceCode.ast),
		other => other.type === 'TSDeclareFunction' && nameOf(other.id) === declared
	)
}

export const noUnknownParameter = visitRule(context => ({
	':function > :matches(Identifier.params, AssignmentPattern.params):matches([typeAnnotation.typeAnnotation.type="TSUnknownKeyword"], [left.typeAnnotation.typeAnnotation.type="TSUnknownKeyword"])':
		(node: ESTree.Node) => {
			if (Predicate.isNullish(node.parent) || !isFunction(node.parent)) return
			if (!ownsParameters(context, node.parent)) return
			const name = textOf(node)
			const body = node.parent.body ?? node.parent
			const reads = readsOf(variableOf(context, body, name))
			// A thrown value only ever becomes a typed failure's `cause`.
			if (
				Array.isArrayNonEmpty(reads) &&
				Array.every(reads, read => {
					const held = called(read.parent) === 'Option.some' ? read.parent.parent : read.parent
					return held?.type === 'Property' && propertyName(held) === 'cause'
				})
			) {
				return
			}
			const checks = Array.map(within(context, body), part => checkOf(context, part, name))
			if (
				matches(/^(?:cause|error|failure)$/u)(name) ||
				Array.some(checks, matches(/^instanceof .*Error$|\.is\w*Error$|\.isTagged$|^Schema\.\w+\([\w.]*Error\)$/u))
			) {
				context.report({
					message:
						'A function that sorts failures takes the union of failures its callers pass, so a field whose type changes stops compiling instead of silently not matching: type this parameter with that union.',
					node
				})
				return
			}
			if (
				!Array.some(
					checks,
					matches(/^(?:instanceof|typeof)|\.(?:has|is)[A-Z]\w*$|^Schema\.(?:asserts|decodeUnknown|is)\w*\(/u)
				)
			) {
				context.report({
					message:
						'Type this parameter with what callers pass; only a decoder takes unknown, checking it with Schema.decodeUnknown*, Schema.is, a guard such as Predicate.hasProperty or instanceof, or returning `value is T`.',
					node
				})
			}
		}
}))
