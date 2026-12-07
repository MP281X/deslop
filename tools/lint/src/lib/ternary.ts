import {Array, Option, String} from 'effect'

import type {Context, ESTree} from 'vite-plus/lint/plugins'

// These never need parentheses as a ternary's test.
const TIGHT_TESTS = [
	'AwaitExpression',
	'BinaryExpression',
	'CallExpression',
	'ChainExpression',
	'Identifier',
	'Literal',
	'LogicalExpression',
	'MemberExpression',
	'NewExpression',
	'TaggedTemplateExpression',
	'TemplateLiteral',
	'ThisExpression',
	'TSNonNullExpression',
	'UnaryExpression'
]

// A ternary sits in these positions without parentheses.
const OPEN_PARENTS = [
	'ArrayExpression',
	'ArrowFunctionExpression',
	'AssignmentExpression',
	'AssignmentPattern',
	'CallExpression',
	'NewExpression',
	'Property',
	'ReturnStatement',
	'SpreadElement',
	'TemplateLiteral',
	'VariableDeclarator'
]

export type TernaryTest = {swapped: boolean; text: string}

function wrap(text: string, options: {readonly tight: boolean}) {
	return options.tight ? text : `(${text})`
}

// A negated test reads as its positive with the branches swapped, which no-negated-condition asks for.
export function ternaryTest(context: Context, node: ESTree.Node) {
	if (node.type === 'UnaryExpression' && node.operator === '!') {
		return {
			swapped: true,
			text: wrap(context.sourceCode.getText(node.argument), {tight: Array.contains(TIGHT_TESTS, node.argument.type)})
		}
	}
	return Option.match(
		node.type === 'BinaryExpression' && (node.operator === '!==' || node.operator === '!=')
			? Array.findFirst(
					context.sourceCode.getTokensBetween(node.left, node.right),
					token => token.value === node.operator
				)
			: Option.none(),
		{
			onNone: () => ({
				swapped: false,
				text: wrap(context.sourceCode.getText(node), {tight: Array.contains(TIGHT_TESTS, node.type)})
			}),
			onSome: operator => ({
				swapped: true,
				text: `${String.slice(context.sourceCode.text, node.range[0], operator.range[0])}=${String.slice(operator.value, 1)}${String.slice(context.sourceCode.text, operator.range[1], node.range[1])}`
			})
		}
	)
}

// Choosing true or false is the test itself, which no-unneeded-ternary asks for.
export function ternaryText(input: {parent: ESTree.Node | null; test: string; whenFalse: string; whenTrue: string}) {
	if (input.whenTrue === 'true' && input.whenFalse === 'false') return input.test
	if (input.whenTrue === 'false' && input.whenFalse === 'true') return `!(${input.test})`
	return wrap(`${input.test} ? ${input.whenTrue} : ${input.whenFalse}`, {
		tight: Option.exists(Option.fromNullishOr(input.parent), parent => Array.contains(OPEN_PARENTS, parent.type))
	})
}
