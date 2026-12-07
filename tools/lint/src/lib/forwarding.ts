import {Array, Function, Number, Option, Predicate, String, pipe} from 'effect'

import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {
	boundReads,
	matches,
	readable,
	returnedExpression,
	rootName,
	singleRead,
	singleUseThunk,
	variableFromScope
} from '#lib/ast.ts'

export const REPEATING = [
	'ArrowFunctionExpression',
	'DoWhileStatement',
	'ForInStatement',
	'ForOfStatement',
	'ForStatement',
	'FunctionDeclaration',
	'FunctionExpression',
	'WhileStatement'
]

export function isExport(node: ESTree.Node) {
	return node.type === 'ExportNamedDeclaration' || node.type === 'ExportDefaultDeclaration'
}

export function constantFunction(input: {context: Context; node: ESTree.Function | ESTree.ArrowFunctionExpression}) {
	if (
		input.node.async ||
		input.node.generator ||
		Array.isArrayNonEmpty(input.node.params) ||
		Predicate.isNotNullish(input.node.typeParameters) ||
		isExport(input.node.parent) ||
		(input.node.parent.type === 'VariableDeclarator' &&
			Option.exists(Option.fromNullishOr(input.node.parent.parent.parent), isExport)) ||
		(input.node.type !== 'FunctionDeclaration' &&
			!(
				input.node.parent.type === 'VariableDeclarator' &&
				input.node.parent.parent.type === 'VariableDeclaration' &&
				input.node.parent.parent.kind === 'const'
			))
	) {
		return false
	}
	const returned = returnedExpression(input.node)
	return (
		Predicate.isNotNullish(returned) &&
		((returned.type === 'Literal' && !Predicate.hasProperty(returned, 'regex')) ||
			(returned.type === 'TemplateLiteral' && Array.isArrayEmpty(returned.expressions))) &&
		Option.exists(boundReads(input), reads =>
			Array.every(
				reads,
				reference =>
					reference.identifier.parent.type === 'CallExpression' &&
					reference.identifier.parent.callee === reference.identifier
			)
		)
	)
}

export function parameterName(parameter: ESTree.ParamPattern) {
	if (parameter.type === 'Identifier') return Option.some(parameter.name)
	if (parameter.type === 'RestElement' && parameter.argument.type === 'Identifier') {
		return Option.some(parameter.argument.name)
	}
	return Option.none()
}

function forwarded(input: {args: ESTree.CallExpression['arguments']; names: string[]}) {
	return (
		input.args.length === input.names.length &&
		Array.every(input.args, (argument, index) => {
			const name = input.names[index]
			if (argument.type === 'SpreadElement') {
				return argument.argument.type === 'Identifier' && argument.argument.name === name
			}
			return argument.type === 'Identifier' && argument.name === name
		})
	)
}

function callGroups(node: ESTree.Node): {callee: ESTree.Node; groups: ESTree.CallExpression['arguments'][]} {
	if (node.type !== 'CallExpression') return {callee: node, groups: []}
	const inner = callGroups(node.callee)
	return {callee: inner.callee, groups: Array.append(inner.groups, node.arguments)}
}

// Effect modules export plain functions, so `Effect.succeed` runs without `this`; a method such as `Schema.String.annotate` needs its receiver.
function detachable(input: {context: Context; node: ESTree.Node}) {
	if (input.node.type === 'Identifier') return true
	if (input.node.type !== 'MemberExpression' || input.node.object.type !== 'Identifier') return false
	return pipe(
		rootName(input.node),
		Option.flatMap(name => variableFromScope({name, scope: input.context.sourceCode.getScope(input.node)})),
		Option.exists(variable =>
			Array.some(
				variable.defs,
				definition =>
					definition.type === 'ImportBinding' &&
					definition.parent?.type === 'ImportDeclaration' &&
					// `effect` exports its modules, and `effect/Schema` exports objects such as `String` too.
					(definition.parent.source.value === 'effect' ||
						(definition.node.type === 'ImportNamespaceSpecifier' &&
							matches(/^effect\//u)(definition.parent.source.value)))
			)
		)
	)
}

function forwardedChain(input: {context: Context; names: string[]; returned: ESTree.Node}) {
	const chain = callGroups(input.returned)
	function fixed(node: ESTree.Node) {
		return node.type === 'Literal' || Option.exists(rootName(node), root => !Array.contains(input.names, root))
	}
	return Array.matchRight(chain.groups, {
		onEmpty: Function.constFalse,
		onNonEmpty: (earlier, last) =>
			fixed(chain.callee) &&
			Array.every(Array.flatten(earlier), fixed) &&
			forwarded({args: last, names: input.names}) &&
			(Array.isArrayNonEmpty(earlier) || detachable({context: input.context, node: chain.callee}))
	})
}

function directFunctionBody(node: ESTree.Function | ESTree.ArrowFunctionExpression) {
	// An async function also turns a throw into a rejected Promise, and a generator returns an iterator.
	if (node.async || node.generator) return
	const names = pipe(node.params, Array.map(parameterName), Array.getSomes)
	if (Array.isArrayEmpty(names) || names.length !== node.params.length) return
	const returned = returnedExpression(node)
	if (Predicate.isNullish(returned)) return
	return {names, returned}
}

export function exactForwardingFunction(input: {
	context: Context
	node: ESTree.Function | ESTree.ArrowFunctionExpression
}) {
	const body = directFunctionBody(input.node)
	if (body === undefined || !Option.exists(boundReads(input), reads => reads.length === 1)) {
		return false
	}
	if (body.returned.type === 'Identifier') return body.names.length === 1 && body.returned.name === body.names[0]
	return (
		(body.returned.type === 'NewExpression' &&
			body.returned.callee.type === 'Identifier' &&
			forwarded({args: body.returned.arguments, names: body.names})) ||
		forwardedChain({context: input.context, ...body})
	)
}

export function isIdentity(node: ESTree.Function | ESTree.ArrowFunctionExpression) {
	const [parameter] = node.params
	const returned = returnedExpression(node)
	return (
		node.params.length === 1 &&
		parameter?.type === 'Identifier' &&
		returned?.type === 'Identifier' &&
		returned.name === parameter.name
	)
}

export function indirectionMessage(input: {context: Context; node: ESTree.Function | ESTree.ArrowFunctionExpression}) {
	if (constantFunction(input) && !singleUseThunk(input)) {
		return 'Inline this argument-free literal return at its call sites.'
	}
	if (isIdentity(input.node)) return 'Pass Function.identity from effect instead of this function.'
	const returned = returnedExpression(input.node)
	if (exactForwardingFunction(input) && returned?.type === 'CallExpression') {
		return `Use ${input.context.sourceCode.getText(returned.callee)} directly; this function only passes its parameters on.`
	}
	return 'Inline this function at its only use: write its body where it is called, or pass `parameter => body` where it is passed; rename a parameter that would shadow.'
}

function unexportedBindingName(node: ESTree.Function | ESTree.ArrowFunctionExpression) {
	if (node.type === 'FunctionDeclaration' && node.id !== null && !isExport(node.parent)) {
		return Option.some(node.id.name)
	}
	if (
		node.parent.type === 'VariableDeclarator' &&
		node.parent.id.type === 'Identifier' &&
		node.parent.id.typeAnnotation === null &&
		!Option.exists(Option.fromNullishOr(node.parent.parent.parent), isExport)
	) {
		return Option.some(node.parent.id.name)
	}
	return Option.none()
}

// Inlining a call copies each argument into every use of its parameter, so an argument whose parameter is read twice must be a name or a literal.
function copiesSafely(input: {
	call: ESTree.CallExpression
	context: Context
	names: string[]
	returned: ESTree.Expression
}) {
	return Array.every(input.names, (name, index) => {
		const argument = input.call.arguments[index]
		return (
			argument?.type === 'Identifier' ||
			argument?.type === 'Literal' ||
			Option.exists(
				variableFromScope({name, scope: input.context.sourceCode.getScope(input.returned)}),
				variable => variable.references.length <= 1
			)
		)
	})
}

// A function read once, as a call or an argument, reads better as its body there: one line anywhere, a longer call only where readable allows it.
export function singleUseFunction(input: {context: Context; node: ESTree.Function | ESTree.ArrowFunctionExpression}) {
	const body = directFunctionBody(input.node)
	if (
		body === undefined ||
		input.node.typeParameters !== null ||
		input.node.returnType?.typeAnnotation.type === 'TSTypePredicate'
	) {
		return false
	}
	const oneLine = !String.includes(input.context.sourceCode.getText(body.returned), '\n')
	return pipe(
		unexportedBindingName(input.node),
		Option.flatMap(name => singleRead({context: input.context, name, node: input.node})),
		Option.filter(read => !Number.between(read.range[0], {maximum: input.node.range[1], minimum: input.node.range[0]})),
		Option.exists(read => {
			if (read.parent.type !== 'CallExpression') return false
			if (read.parent.callee !== read) {
				return oneLine && Array.some(read.parent.arguments, argument => argument === read)
			}
			if (!copiesSafely({call: read.parent, context: input.context, ...body})) return false
			return (
				oneLine ||
				(body.returned.type === 'CallExpression' &&
					readable({context: input.context, init: body.returned, read: read.parent}))
			)
		})
	)
}
