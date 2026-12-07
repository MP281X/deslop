import {Array, Option, Predicate} from 'effect'

import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {containsNode, isFunction, memberName, optionKeys, resolveBinding} from '#lib/ast.ts'
import {importedMember} from '#lib/imports.ts'
import {isClockWait} from '#lib/test-api.ts'

// A clock wait, a yield to the scheduler, or an awaited tick such as `await Promise.resolve()`.
export function isWait(context: Context, node: ESTree.Node) {
	if (isClockWait(context, node)) return true
	if (node.type === 'MemberExpression') {
		return importedMember({context, importedName: 'Effect', node, propertyName: 'yieldNow'})
	}
	return (
		node.type === 'AwaitExpression' &&
		node.argument.type === 'CallExpression' &&
		node.argument.callee.type === 'MemberExpression' &&
		node.argument.callee.object.type === 'Identifier' &&
		node.argument.callee.object.name === 'Promise' &&
		Option.contains(memberName(node.argument.callee), 'resolve')
	)
}

function exits(node: ESTree.Node) {
	return Array.contains(['BreakStatement', 'ReturnStatement', 'ThrowStatement'], node.type)
}

function advances(node: ESTree.Node, counter: string) {
	return (
		(node.type === 'UpdateExpression' && node.argument.type === 'Identifier' && node.argument.name === counter) ||
		(node.type === 'AssignmentExpression' &&
			(node.operator === '+=' || node.operator === '-=') &&
			node.left.type === 'Identifier' &&
			node.left.name === counter)
	)
}

// `i < 3` that the loop itself advances bounds it without asking the system under test anything.
function countsTo(context: Context, loop: Loop) {
	if (Predicate.isNullish(loop.test) || loop.test.type !== 'BinaryExpression') return false
	if (!Array.contains(['<', '<=', '>', '>='], loop.test.operator)) return false
	return Array.some([loop.test.left, loop.test.right], counter => {
		if (counter.type !== 'Identifier') return false
		return (
			containsNode({
				context,
				matches: node => advances(node, counter.name),
				node: loop.body,
				throughFunctions: false
			}) ||
			(loop.type === 'ForStatement' &&
				Predicate.isNotNullish(loop.update) &&
				containsNode({
					context,
					matches: node => advances(node, counter.name),
					node: loop.update,
					throughFunctions: false
				}))
		)
	})
}

export function isPipe(node: ESTree.CallExpression) {
	return (
		(node.callee.type === 'Identifier' && node.callee.name === 'pipe') ||
		(node.callee.type === 'MemberExpression' && Option.contains(memberName(node.callee), 'pipe'))
	)
}

export function pipedFrom(node: ESTree.CallExpression) {
	if (
		node.parent.type === 'CallExpression' &&
		Array.some(node.parent.arguments, argument => argument === node) &&
		isPipe(node.parent)
	) {
		return node.parent
	}
	return node
}

// `{until}` or `{while}` without `times` repeats until the system under test changes, like a loop with no counter.
export function untilUnbounded(context: Context, argument: ESTree.Node) {
	const keys = optionKeys(resolveBinding(context, argument))
	return (Array.contains(keys, 'until') || Array.contains(keys, 'while')) && !Array.contains(keys, 'times')
}

// Repeating Queue.take waits for each element, which is the milestone the message asks for.
export function takesEvents(context: Context, node: ESTree.Node) {
	return containsNode({
		context,
		matches: child =>
			child.type === 'MemberExpression' &&
			Array.some(['take', 'takeAll', 'takeN'], propertyName =>
				importedMember({context, importedName: 'Queue', node: child, propertyName})
			),
		node,
		throughFunctions: true
	})
}

// A loop polls when a condition about the outside world ends it: a conditional exit in its body, or a test other than `true` or a counter.
export function polls(context: Context, loop: Loop) {
	return (
		containsNode({
			context,
			matches: node =>
				node.type === 'IfStatement' && containsNode({context, matches: exits, node, throughFunctions: false}),
			node: loop.body,
			throughFunctions: false
		}) ||
		(Predicate.isNotNullish(loop.test) &&
			!(loop.test.type === 'Literal' && loop.test.value === true) &&
			!countsTo(context, loop))
	)
}

export function setsLimit(context: Context, node: ESTree.CallExpression) {
	const body = Array.findFirstIndex(
		node.arguments,
		(argument, index) =>
			isFunction(resolveBinding(context, argument)) || (index > 0 && argument.type === 'CallExpression')
	)
	return Array.some(node.arguments, (argument, index) => {
		const value = resolveBinding(context, argument)
		if (value.type === 'ObjectExpression') {
			return Array.some(optionKeys(value), key => Array.contains(['repeats', 'retry', 'timeout'], key))
		}
		return Option.exists(body, position => index > position)
	})
}

export type Loop = ESTree.DoWhileStatement | ESTree.ForStatement | ESTree.WhileStatement
