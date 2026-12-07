import {Array, Option, Order, Predicate, String, pipe} from 'effect'

import type {Context, ESTree, Fixer} from 'vite-plus/lint/plugins'

import {boundReads, memberName, returnedExpression, variableFromScope} from '#lib/ast.ts'
import {unwrapped} from '#lib/binding-inline.ts'
import {isView} from '#lib/const-alias.ts'
import {isExport, parameterName} from '#lib/forwarding.ts'
import {isOptional} from '#lib/one-use.ts'

// A name, literal or field read computes nothing an inlined call would repeat.
function plainOperand(node: ESTree.Node): boolean {
	const inner = unwrapped(node)
	if (inner.type === 'ChainExpression') return plainOperand(inner.expression)
	if (inner.type === 'SpreadElement') return plainOperand(inner.argument)
	if (inner.type === 'MemberExpression') {
		return plainOperand(inner.object) && (!inner.computed || plainOperand(inner.property))
	}
	return (
		inner.type === 'Identifier' ||
		inner.type === 'ThisExpression' ||
		inner.type === 'Literal' ||
		(inner.type === 'TemplateLiteral' && Array.isArrayEmpty(inner.expressions))
	)
}

// A pipe through two or more steps composes them, which is logic of its own.
function composesSteps(node: ESTree.CallExpression | ESTree.NewExpression) {
	if (node.callee.type === 'Identifier') return node.callee.name === 'pipe' && node.arguments.length >= 3
	return (
		node.callee.type === 'MemberExpression' &&
		Option.contains(memberName(node.callee), 'pipe') &&
		node.arguments.length >= 2
	)
}

function trivialExpression(node: ESTree.Node): Option.Option<string> {
	const inner = unwrapped(node)
	if (inner.type === 'ChainExpression') return trivialExpression(inner.expression)
	if (inner.type === 'Identifier') return Option.some('names another value')
	if (inner.type === 'MemberExpression' && plainOperand(inner)) return Option.some('reads one field')
	if (
		(inner.type === 'CallExpression' || inner.type === 'NewExpression') &&
		inner.callee.type !== 'Super' &&
		plainOperand(inner.callee) &&
		Array.every(inner.arguments, plainOperand) &&
		!composesSteps(inner)
	) {
		if (inner.type === 'NewExpression') return Option.some('constructs one value')
		return Option.some('makes one call')
	}
	return Option.none()
}

// A named function whose whole body is one call, constructor, field read or name holds no logic of its own, however many places call it.
export function trivialFunction(node: ESTree.Function | ESTree.ArrowFunctionExpression) {
	if (
		node.async ||
		node.generator ||
		node.returnType?.typeAnnotation.type === 'TSTypePredicate' ||
		isView(node) ||
		!(node.type === 'FunctionDeclaration' || (node.parent.type === 'VariableDeclarator' && node.parent.init === node))
	) {
		return Option.none()
	}
	const returned = returnedExpression(node)
	if (Predicate.isNotNullish(returned)) {
		return Option.map(trivialExpression(returned), kind => ({expression: returned, kind, statement: false}))
	}
	if (node.body?.type !== 'BlockStatement' || node.body.body.length !== 1) return Option.none()
	const statement = node.body.body[0]
	if (statement?.type !== 'ExpressionStatement') return Option.none()
	return Option.map(trivialExpression(statement.expression), kind => ({
		expression: statement.expression,
		kind,
		statement: true
	}))
}

// An argument keeps its text where it stays an argument, and anywhere else unless it needs no parentheses.
function operandText(context: Context, node: ESTree.Node, place: ESTree.Node) {
	const text = context.sourceCode.getText(node)
	if (
		((place.parent?.type === 'CallExpression' || place.parent?.type === 'NewExpression') &&
			place.parent.callee !== place) ||
		Array.contains(
			['CallExpression', 'Identifier', 'Literal', 'MemberExpression', 'TemplateLiteral', 'ThisExpression'],
			node.type
		)
	) {
		return text
	}
	return `(${text})`
}

function functionStatement(node: ESTree.Function | ESTree.ArrowFunctionExpression) {
	if (node.type === 'FunctionDeclaration') return node
	return node.parent.parent
}

function within(node: ESTree.Node, outer: ESTree.Node) {
	return node.range[0] >= outer.range[0] && node.range[1] <= outer.range[1]
}

// An import only the removed function's signature read goes with it: the whole import once none of its names stay read, else its one name.
function orphaned(
	input: {context: Context; declaration: ESTree.Node; expression: ESTree.Node},
	specifier: ESTree.ImportDeclaration['specifiers'][number]
) {
	const variable = Option.getOrUndefined(
		variableFromScope({name: specifier.local.name, scope: input.context.sourceCode.getScope(specifier)})
	)
	if (variable === undefined) return false
	return Array.every(
		variable.references,
		reference => within(reference.identifier, input.declaration) && !within(reference.identifier, input.expression)
	)
}

// A comment on its own line above a declaration belongs to it, as does one that ends its last line.
function ownLine(context: Context, start: number) {
	return pipe(context.sourceCode.text, String.slice(0, start), String.match(/(?:^|\n)[\t ]*$/u), Option.isSome)
}

function removalEnd(context: Context, node: ESTree.Node | ESTree.Comment): number {
	return Option.match(Option.fromNullishOr(context.sourceCode.getTokenAfter(node, {includeComments: true})), {
		onNone: () => node.range[1],
		onSome: token => {
			if ((token.type === 'Line' || token.type === 'Block') && !ownLine(context, token.range[0])) {
				return removalEnd(context, token)
			}
			return token.range[0]
		}
	})
}

export type Inlined = {
	context: Context
	expression: ESTree.Expression
	fixer: Fixer
	node: ESTree.Function | ESTree.ArrowFunctionExpression
	statement: boolean
}

// One call written as the body, each argument in place of its parameter; a name the body reads must mean the same at the call.
function inlinedCall(input: Inlined, call: ESTree.Node, callee: ESTree.Node) {
	if (
		call.type !== 'CallExpression' ||
		call.callee !== callee ||
		call.optional ||
		call.arguments.length !== input.node.params.length ||
		(callee.range[0] >= input.node.range[0] && callee.range[1] <= input.node.range[1]) ||
		(input.statement && call.parent.type !== 'ExpressionStatement') ||
		!Array.every(input.context.sourceCode.getScope(input.node).through, reference =>
			Option.match(
				variableFromScope({name: reference.identifier.name, scope: input.context.sourceCode.getScope(call)}),
				{onNone: () => reference.resolved === null, onSome: variable => variable === reference.resolved}
			)
		)
	) {
		return Option.none()
	}
	const uses = pipe(
		input.node.params,
		Array.flatMap((parameter, index) =>
			pipe(
				parameterName(parameter),
				Option.flatMap(name => Option.fromNullishOr(input.context.sourceCode.getScope(input.node).set.get(name))),
				Option.toArray,
				Array.flatMap(variable => Array.filter(variable.references, reference => reference.isRead())),
				Array.map(reference => ({argument: call.arguments[index], identifier: reference.identifier}))
			)
		),
		Array.sort(Order.mapInput(Order.Number, (use: {identifier: ESTree.Node}) => use.identifier.range[0]))
	)
	// An argument with effects runs exactly once, in the order the call ran it.
	if (
		!Array.every(call.arguments, argument => argument.type === 'Identifier' || argument.type === 'Literal') &&
		(uses.length !== call.arguments.length ||
			!Array.every(uses, (use, index) => use.argument === call.arguments[index]))
	) {
		return Option.none()
	}
	const start = input.expression.range[0]
	return Option.some(
		input.fixer.replaceText(
			call,
			Array.reduceRight(uses, input.context.sourceCode.getText(input.expression), (body, use) => {
				if (use.argument === undefined || use.argument.type === 'SpreadElement') return body
				return `${String.slice(body, 0, use.identifier.range[0] - start)}${operandText(input.context, use.argument, use.identifier)}${String.slice(body, use.identifier.range[1] - start)}`
			})
		)
	)
}

// Every call of a local trivial function becomes its body, once each call passes all its parameters.
export function inlineFixes(input: Inlined) {
	const declaration = functionStatement(input.node)
	if (
		declaration === null ||
		Option.exists(Option.fromNullishOr(declaration.parent), isExport) ||
		(declaration.type === 'VariableDeclaration' && declaration.declarations.length !== 1) ||
		input.node.typeParameters !== null ||
		!Array.every(input.node.params, parameter => parameter.type === 'Identifier' && !isOptional(parameter)) ||
		Array.some(input.context.sourceCode.getTokens(input.node), token =>
			Array.contains(['arguments', 'this'], token.value)
		)
	) {
		return []
	}
	const replacements = pipe(
		boundReads({context: input.context, node: input.node}),
		Option.getOrElse(Array.empty),
		Array.map(reference => inlinedCall(input, reference.identifier.parent, reference.identifier))
	)
	if (Array.isArrayEmpty(replacements) || !Array.every(replacements, Option.isSome)) return []
	return [
		input.fixer.removeRange([
			pipe(
				input.context.sourceCode.getCommentsBefore(declaration),
				Array.findFirst(comment => ownLine(input.context, comment.range[0])),
				Option.match({onNone: () => declaration.range[0], onSome: comment => comment.range[0]})
			),
			removalEnd(input.context, declaration)
		]),
		...Array.getSomes(replacements),
		...pipe(
			input.context.sourceCode.getScope(input.node).through,
			Array.flatMap(reference => Option.toArray(Option.fromNullishOr(reference.resolved))),
			Array.flatMap(variable => Array.filter(variable.defs, definition => definition.type === 'ImportBinding')),
			Array.map(definition => definition.parent),
			Array.dedupeWith((left, right) => left === right),
			Array.flatMap(statement => {
				if (statement?.type !== 'ImportDeclaration') return []
				const specifiers = Array.filter(statement.specifiers, specifier => orphaned({...input, declaration}, specifier))
				if (specifiers.length === statement.specifiers.length) return [input.fixer.remove(statement)]
				if (specifiers.length !== 1) return []
				return Array.flatMap(specifiers, specifier => {
					const before = input.context.sourceCode.getTokenBefore(specifier)
					const after = input.context.sourceCode.getTokenAfter(specifier)
					if (before?.value === ',') return [input.fixer.removeRange([before.range[0], specifier.range[1]])]
					return [input.fixer.removeRange([specifier.range[0], after?.range[1] ?? specifier.range[1]])]
				})
			})
		)
	]
}
