import {Array, Option, Predicate, Record, String, pipe} from 'effect'

import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {insideGenerator, isFunction, memberName, returnedExpression, variableOf} from '#lib/ast.ts'
import {effectImport, importedMember} from '#lib/imports.ts'
import {operation} from '#lib/operation.ts'
import {sameText} from '#lib/string-shapes.ts'

const GUARDS: Record<string, string> = {
	bigint: 'isBigInt',
	boolean: 'isBoolean',
	function: 'isFunction',
	number: 'isNumber',
	string: 'isString',
	symbol: 'isSymbol',
	undefined: 'isUndefined'
}

function optionCheck(context: Context, test: ESTree.Node, text: string, options: {readonly some: boolean}): boolean {
	if (test.type === 'UnaryExpression' && test.operator === '!') {
		return optionCheck(context, test.argument, text, {some: !options.some})
	}
	const variant = options.some ? {name: 'isSome', operator: '&&'} : {name: 'isNone', operator: '||'}
	if (test.type === 'LogicalExpression' && test.operator === variant.operator) {
		return optionCheck(context, test.left, text, options) || optionCheck(context, test.right, text, options)
	}
	return (
		test.type === 'CallExpression' &&
		test.callee.type === 'MemberExpression' &&
		importedMember({context, importedName: 'Option', node: test.callee}) &&
		Option.exists(
			memberName(test.callee),
			name => name === variant.name || (options.some && Array.contains(['exists', 'contains'], name))
		) &&
		Predicate.isNotUndefined(test.arguments[0]) &&
		context.sourceCode.getText(test.arguments[0]) === text
	)
}

function exits(node: ESTree.Statement): boolean {
	return (
		Array.contains(['ContinueStatement', 'ReturnStatement', 'ThrowStatement'], node.type) ||
		(node.type === 'BlockStatement' && Array.some(node.body, exits))
	)
}

function earlyExit(context: Context, node: ESTree.Node, text: string) {
	if (node.parent?.type !== 'BlockStatement' && node.parent?.type !== 'Program') return false
	return pipe(
		node.parent.body,
		Array.takeWhile(statement => statement !== node),
		Array.some(
			statement =>
				statement.type === 'IfStatement' &&
				exits(statement.consequent) &&
				optionCheck(context, statement.test, text, {some: false})
		)
	)
}

function guardedOption(context: Context, node: ESTree.Node, text: string): boolean {
	if (Predicate.isNull(node.parent) || node.parent.type === 'FunctionDeclaration') return false
	return (
		((node.parent.type === 'IfStatement' || node.parent.type === 'ConditionalExpression') &&
			node.parent.consequent === node &&
			optionCheck(context, node.parent.test, text, {some: true})) ||
		(node.parent.type === 'LogicalExpression' &&
			node.parent.right === node &&
			((node.parent.operator === '&&' && optionCheck(context, node.parent.left, text, {some: true})) ||
				(node.parent.operator === '||' && optionCheck(context, node.parent.left, text, {some: false})))) ||
		earlyExit(context, node, text) ||
		guardedOption(context, node.parent, text)
	)
}

export function optionRead(context: Context, node: ESTree.Node) {
	if (
		node.type === 'MemberExpression' &&
		importedMember({context, importedName: 'Option', node, propertyName: 'getOrThrow'}) &&
		node.parent.type === 'CallExpression'
	) {
		const value = node.parent.arguments[0]
		if (
			Predicate.isNotUndefined(value) &&
			(node.parent.callee === node ||
				(node.parent.callee.type === 'Identifier' &&
					node.parent.callee.name === 'pipe' &&
					node.parent.arguments[1] === node)) &&
			guardedOption(context, node.parent, context.sourceCode.getText(value))
		) {
			return operation('Option.match, Option.map or Option.getOrElse', 'unwrapping after a guard', node)
		}
	}
	// A generator returns early on None and reads `.value`, which option-early-return asks for.
	if (
		node.type === 'MemberExpression' &&
		Option.contains(memberName(node), 'value') &&
		!insideGenerator(node) &&
		guardedOption(context, node, context.sourceCode.getText(node.object))
	) {
		return operation('Option.match, Option.map or Option.getOrElse', 'reading .value after a guard', node)
	}
	return []
}

const GUARD_SHAPES: Record<string, string> = {
	'!= null': 'isNotNullish',
	'!== null': 'isNotNull',
	'!== null && !Array.isArray && typeof === object': 'isObject',
	'!== null && typeof === object': 'isObjectOrArray',
	'!== undefined': 'isNotUndefined',
	'== null': 'isNullish',
	'=== null': 'isNull',
	'=== undefined': 'isUndefined',
	'instanceof Date': 'isDate',
	'instanceof Error': 'isError',
	'instanceof Map': 'isMap',
	'instanceof RegExp': 'isRegExp',
	'instanceof Set': 'isSet',
	'instanceof Uint8Array': 'isUint8Array',
	...Record.mapKeys(GUARDS, name => `typeof === ${name}`)
}

export function subject(node: ESTree.Node, name: string) {
	return node.type === 'Identifier' && node.name === name
}

function comparison(subjectNode: ESTree.Node, other: ESTree.Node, operator: string, name: string) {
	if (
		subjectNode.type === 'UnaryExpression' &&
		subjectNode.operator === 'typeof' &&
		subject(subjectNode.argument, name) &&
		other.type === 'Literal' &&
		Predicate.isString(other.value)
	) {
		return Option.some(`typeof ${operator} ${other.value}`)
	}
	if (!subject(subjectNode, name)) return Option.none()
	if (other.type === 'Literal' && other.raw === 'null') return Option.some(`${operator} null`)
	if (subject(other, 'undefined')) return Option.some(`${operator} undefined`)
	return Option.none()
}

function guardParts(node: ESTree.Expression, name: string): Option.Option<string[]> {
	if (node.type === 'LogicalExpression' && node.operator === '&&') {
		return Option.map(Option.all([guardParts(node.left, name), guardParts(node.right, name)]), Array.flatten)
	}
	if (
		node.type === 'UnaryExpression' &&
		node.operator === '!' &&
		node.argument.type === 'CallExpression' &&
		node.argument.callee.type === 'MemberExpression' &&
		subject(node.argument.callee.object, 'Array') &&
		Option.contains(memberName(node.argument.callee), 'isArray') &&
		node.argument.arguments.length === 1 &&
		Array.every(node.argument.arguments, argument => subject(argument, name))
	) {
		return Option.some(['!Array.isArray'])
	}
	if (node.type !== 'BinaryExpression') return Option.none()
	if (node.operator === 'instanceof') {
		if (subject(node.left, name) && node.right.type === 'Identifier') {
			return Option.some([`instanceof ${node.right.name}`])
		}
		return Option.none()
	}
	return pipe(
		comparison(node.left, node.right, node.operator, name),
		Option.orElse(() => comparison(node.right, node.left, node.operator, name)),
		Option.map(Array.of)
	)
}

function replaceableGuard(node: ESTree.Node) {
	if (
		node.type !== 'ArrowFunctionExpression' &&
		node.type !== 'FunctionDeclaration' &&
		node.type !== 'FunctionExpression'
	) {
		return Option.none<string>()
	}
	const predicate = node.returnType?.typeAnnotation
	const returned = returnedExpression(node)
	if (
		predicate?.type !== 'TSTypePredicate' ||
		predicate.asserts ||
		predicate.parameterName.type !== 'Identifier' ||
		Predicate.isNullish(returned)
	) {
		return Option.none<string>()
	}
	return pipe(
		guardParts(returned, predicate.parameterName.name),
		Option.map(parts => pipe(parts, Array.sort(String.Order), Array.join(' && '))),
		Option.flatMap(key => Record.get(GUARD_SHAPES, key))
	)
}

export function enclosingGuard(node: ESTree.Node): boolean {
	if (isFunction(node)) return Option.isSome(replaceableGuard(node))
	return Predicate.isNotNull(node.parent) && enclosingGuard(node.parent)
}

export function typeGuard(_context: Context, node: ESTree.Node) {
	return Option.match(replaceableGuard(node), {
		onNone: () => [],
		onSome: name => operation(`Predicate.${name}`, 'a hand-written type guard', node)
	})
}

function ambient(node: ESTree.Node): boolean {
	return (
		(Predicate.hasProperty(node, 'declare') && node.declare) ||
		node.type === 'TSDeclareFunction' ||
		(Predicate.isNotNull(node.parent) && ambient(node.parent))
	)
}

export function typeTest(context: Context, node: ESTree.Node) {
	if (node.type !== 'UnaryExpression' || node.operator !== 'typeof' || enclosingGuard(node)) return []
	if (
		node.argument.type === 'Identifier' &&
		!Option.exists(variableOf(context, node.argument), variable => Array.isArrayNonEmpty(variable.defs))
	) {
		return []
	}
	return operation(
		'the corresponding Predicate guard (isString, isNumber, isBoolean, isFunction, isObject or isUndefined)',
		'typeof',
		node,
		{
			fix: fixer => {
				if (
					node.argument.type !== 'Identifier' ||
					Option.exists(variableOf(context, node.argument), variable =>
						Array.some(variable.defs, definition => ambient(definition.node))
					) ||
					node.parent.type !== 'BinaryExpression' ||
					node.parent.left !== node ||
					(node.parent.operator !== '===' && node.parent.operator !== '!==') ||
					node.parent.right.type !== 'Literal' ||
					!Predicate.isString(node.parent.right.value)
				) {
					return []
				}
				const guard = GUARDS[node.parent.right.value]
				if (Predicate.isUndefined(guard)) return []
				const negation = node.parent.operator === '!==' ? '!' : ''
				const argument = node.argument.name
				return Option.match(effectImport({context, fixer, name: 'Predicate', node}), {
					onNone: () => [],
					onSome: imports =>
						Array.append(imports, fixer.replaceText(node.parent, `${negation}Predicate.${guard}(${argument})`))
				})
			}
		}
	)
}

function nullishOperand(context: Context, node: ESTree.Expression) {
	if (node.type === 'Literal' && Predicate.isNull(node.value)) return Option.some('null')
	if (
		subject(node, 'undefined') &&
		node.type === 'Identifier' &&
		!Option.exists(variableOf(context, node), variable => Array.isArrayNonEmpty(variable.defs))
	) {
		return Option.some('undefined')
	}
	return Option.none<string>()
}

function logicalOperands(node: ESTree.Expression, operator: string): ESTree.Expression[] {
	if (node.type === 'LogicalExpression' && node.operator === operator) {
		return Array.appendAll(logicalOperands(node.left, operator), logicalOperands(node.right, operator))
	}
	return [node]
}

type NullishCheck = {nullish: string; subject: ESTree.Node}

function doubled(context: Context, first: NullishCheck, second: NullishCheck) {
	return first.nullish !== second.nullish && sameText(context, first.subject, second.subject)
}

function nullishChecks(context: Context, node: ESTree.LogicalExpression) {
	const operator = node.operator === '&&' ? '!==' : '==='
	const checks = Array.flatMap(logicalOperands(node, node.operator), operand => {
		if (operand.type === 'BinaryExpression' && operand.operator === operator) {
			return Option.toArray(
				Option.map(nullishOperand(context, operand.right), missing => ({
					node: operand,
					nullish: missing,
					subject: operand.left
				}))
			)
		}
		return []
	})
	return Array.filter(checks, first => Array.some(checks, second => doubled(context, first, second)))
}

function logicalRoot(node: ESTree.LogicalExpression): ESTree.LogicalExpression {
	return node.parent.type === 'LogicalExpression' && node.parent.operator === node.operator
		? logicalRoot(node.parent)
		: node
}

export function pairedNullish(context: Context, node: ESTree.BinaryExpression) {
	return (
		node.parent.type === 'LogicalExpression' &&
		node.parent.operator !== '??' &&
		Array.some(nullishChecks(context, logicalRoot(node.parent)), check => check.node === node)
	)
}

export function nullish(context: Context, node: ESTree.Node) {
	if (
		node.type !== 'LogicalExpression' ||
		node.operator === '??' ||
		enclosingGuard(node) ||
		(node.parent.type === 'LogicalExpression' && node.parent.operator === node.operator)
	) {
		return []
	}
	const checks = nullishChecks(context, node)
	if (Array.isArrayEmpty(checks)) return []
	const guard = node.operator === '&&' ? 'isNotNullish' : 'isNullish'
	return operation(`Predicate.${guard}`, 'testing null and undefined separately', node, {
		fix: fixer =>
			pipe(
				Array.zip(checks, Array.drop(checks, 1)),
				Array.findFirst(pair => {
					if (
						pair[0].subject.type !== 'Identifier' ||
						!doubled(context, pair[0], pair[1]) ||
						context.sourceCode.getTokensBetween(pair[0].node, pair[1].node).length !== 1
					) {
						return Option.none()
					}
					return Option.map(effectImport({context, fixer, name: 'Predicate', node}), imports =>
						Array.append(
							imports,
							fixer.replaceTextRange(
								[pair[0].node.range[0], pair[1].node.range[1]],
								`Predicate.${guard}(${context.sourceCode.getText(pair[0].subject)})`
							)
						)
					)
				}),
				Option.getOrElse(() => [])
			)
	})
}
