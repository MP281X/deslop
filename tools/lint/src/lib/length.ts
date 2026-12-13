import {Array, Option, Predicate, Record, Schema} from 'effect'

import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {memberName, outermost} from '#lib/ast.ts'
import {importedMember} from '#lib/imports.ts'

const LENGTH_TESTS: Record.ReadonlyRecord<string, LengthTest> = {
	'!== 0': 'nonEmpty',
	'< 1': 'empty',
	'<= 0': 'empty',
	'=== 0': 'empty',
	'> 0': 'nonEmpty',
	'>= 1': 'nonEmpty'
}

export type LengthTest = typeof LengthTest.Type

export const LengthTest = Schema.Literals(['empty', 'nonEmpty'])

function isWriteTarget(node: ESTree.Node) {
	if (Predicate.isNull(node.parent)) return false
	return (
		((node.parent.type === 'AssignmentExpression' || node.parent.type === 'AssignmentPattern') &&
			node.parent.left === node) ||
		node.parent.type === 'ArrayPattern' ||
		node.parent.type === 'RestElement' ||
		(node.parent.type === 'Property' && node.parent.value === node && node.parent.parent.type === 'ObjectPattern') ||
		((node.parent.type === 'ForInStatement' || node.parent.type === 'ForOfStatement') && node.parent.left === node) ||
		node.parent.type === 'UpdateExpression' ||
		(node.parent.type === 'UnaryExpression' && node.parent.operator === 'delete')
	)
}

export function isFilteredCount(input: {context: Context; node: ESTree.Node}) {
	if (
		input.node.type !== 'MemberExpression' ||
		input.node.optional ||
		!Option.contains(memberName(input.node), 'length') ||
		input.node.object.type !== 'CallExpression'
	) {
		return false
	}
	const target = outermost(input.node)
	return (
		!input.node.object.optional &&
		input.node.object.callee.type === 'MemberExpression' &&
		!input.node.object.callee.optional &&
		input.node.object.arguments.length === 2 &&
		Array.every(input.node.object.arguments, argument => argument.type !== 'SpreadElement') &&
		importedMember({
			context: input.context,
			importedName: 'Array',
			node: input.node.object.callee,
			propertyName: 'filter'
		}) &&
		!isWriteTarget(target)
	)
}

// Whether a comparison of a length with a literal asks for emptiness; eqeqeq and yoda leave the length on the left.
export function lengthTest(node: ESTree.BinaryExpression | ESTree.PrivateInExpression) {
	if (node.right.type !== 'Literal' || !Predicate.isNumber(node.right.value)) return Option.none()
	return Record.get(LENGTH_TESTS, `${node.operator} ${node.right.value}`)
}
