import {Array, Option, Predicate} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {ESTree} from 'vite-plus/lint/plugins'

function booleanType(node: ESTree.TSType): boolean {
	if (node.type === 'TSBooleanKeyword') return true
	if (node.type === 'TSLiteralType') return node.literal.type === 'Literal' && Predicate.isBoolean(node.literal.value)
	if (node.type === 'TSParenthesizedType') return booleanType(node.typeAnnotation)
	// An optional flag is still a flag; a union with another value type carries data.
	if (node.type === 'TSUnionType') {
		return (
			Array.some(node.types, booleanType) &&
			Array.every(
				node.types,
				member =>
					booleanType(member) ||
					member.type === 'TSUndefinedKeyword' ||
					member.type === 'TSNullKeyword' ||
					(member.type === 'TSTypeReference' &&
						member.typeName.type === 'Identifier' &&
						member.typeName.name === 'Absent')
			)
		)
	}
	return false
}

// A flag argument makes every caller pass a bare `true` or `false`, which reads as nothing at the call site.
function booleanParameter(node: ESTree.ParamPattern): boolean {
	if (node.type === 'TSParameterProperty') return booleanParameter(node.parameter)
	if (node.type === 'AssignmentPattern') {
		return (node.right.type === 'Literal' && Predicate.isBoolean(node.right.value)) || booleanParameter(node.left)
	}
	if (node.type === 'RestElement') return false
	return Option.exists(Option.fromNullishOr(node.typeAnnotation), annotation => booleanType(annotation.typeAnnotation))
}

export const noBooleanParameter = defineRule({
	create: context => {
		function check(node: ESTree.Function | ESTree.ArrowFunctionExpression) {
			for (const parameter of Array.filter(node.params, booleanParameter)) {
				context.report({
					message: 'Replace this boolean parameter with a named choice: a Schema.Literals whose values name each case.',
					node: parameter
				})
			}
		}
		return {
			ArrowFunctionExpression: check,
			FunctionDeclaration: check,
			FunctionExpression: check,
			TSDeclareFunction: check
		}
	},
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'sample.ts': `import {Schema} from 'effect'
export type Size = typeof Size.Type
export const Size = Schema.Literals(['large', 'small'])
export function heading(text: string, size: Size) { return \`\${size}: \${text}\` }`
					}
				]
			}
		},
		type: 'problem'
	}
})
