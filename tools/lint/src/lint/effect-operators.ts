import {Array, Option, Predicate, String, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {variableOf} from '#lib/ast.ts'
import {enclosingGuard, pairedNullish} from '#lib/guard-shapes.ts'
import {effectImport} from '#lib/imports.ts'
import {declaredType, provenString} from '#lint/no-native-method-call.ts'

function sentinel(context: Context, node: ESTree.Expression) {
	if (node.type === 'Literal') {
		if (Predicate.isNull(node.value)) return 'Null'
		if (Predicate.isString(node.value) && String.isEmpty(node.value)) return 'Empty'
	}
	if (
		node.type === 'Identifier' &&
		node.name === 'undefined' &&
		!Option.exists(variableOf(context, node), variable => Array.isArrayNonEmpty(variable.defs))
	) {
		return 'Undefined'
	}
	return undefined
}

function equality(context: Context, node: ESTree.BinaryExpression) {
	const right = sentinel(context, node.right)
	const test = right ?? sentinel(context, node.left)
	const value = Predicate.isUndefined(right) ? node.right : node.left
	if (Predicate.isUndefined(test) || enclosingGuard(node) || (test !== 'Empty' && pairedNullish(context, node))) return
	const invert = node.operator === '!=='
	if (test === 'Empty') {
		// Only isEmpty is a refinement. Its negation preserves a literal union's other members.
		return {
			allowed: provenString(context, value),
			call: invert ? '!String.isEmpty' : 'String.isEmpty',
			name: 'String',
			value
		}
	}
	return {allowed: true, call: `Predicate.is${invert ? 'Not' : ''}${test}`, name: 'Predicate', value}
}

function step(context: Context, node: ESTree.BinaryExpression) {
	if (node.right.type !== 'Literal' || node.right.value !== 1) return
	if (provenString(context, node.left)) return
	// prefer-effect-number owns direct numeric callbacks like Array.map(values, n => n + 1).
	if (
		node.parent.type === 'ArrowFunctionExpression' &&
		node.parent.parent.type === 'CallExpression' &&
		node.parent.body === node &&
		node.parent.params.length === 1 &&
		node.parent.params[0]?.type === 'Identifier' &&
		node.left.type === 'Identifier' &&
		node.parent.params[0].name === node.left.name
	) {
		return
	}
	return {
		allowed: Option.exists(declaredType(context, node.left), type => type.type === 'TSNumberKeyword'),
		call: node.operator === '+' ? 'Number.increment' : 'Number.decrement',
		name: 'Number',
		value: node.left
	}
}

function replacement(context: Context, node: ESTree.BinaryExpression) {
	if (node.operator === '===' || node.operator === '!==') return equality(context, node)
	if (node.operator === '+' || node.operator === '-') return step(context, node)
	return undefined
}

export const effectOperators = defineRule({
	create: context => ({
		BinaryExpression: node => {
			const match = replacement(context, node)
			if (Predicate.isUndefined(match)) return
			context.report({
				fix: fixer => {
					if (!match.allowed || Array.isArrayNonEmpty(context.sourceCode.getCommentsInside(node))) return []
					const text = context.sourceCode.getText(match.value)
					const argument = match.value.type === 'SequenceExpression' ? `(${text})` : text
					return pipe(
						effectImport({context, fixer, name: match.name, node}),
						Option.map(imports => Array.append(imports, fixer.replaceText(node, `${match.call}(${argument})`))),
						Option.getOrElse(() => [])
					)
				},
				message: `Use ${match.call} here. Normalize optional or untrusted inputs at their schema boundary.`,
				node
			})
		}
	}),
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'sample.ts': `import {Predicate} from 'effect'
export function pick(input: {value?: string}) { return Predicate.isUndefined(input.value) ? [] : [input.value] }`
					}
				],
				fixes: [
					{'sample.ts': `export function next(value: number) { return [value + 1] }`},
					{'sample.ts': `export function named(value: string) { return value !== '' ? [value] : [] }`},
					{
						'sample.ts': `export function only(input: {id?: string}) { return input.id === undefined ? [] : [input.id] }`
					}
				],
				rejected: [
					{'sample.ts': `export function previous(input: {size: number}) { return [input.size - 1] } // reported`}
				]
			}
		},
		fixable: 'code',
		type: 'problem'
	}
})
