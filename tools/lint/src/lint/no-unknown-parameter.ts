import {Array, Option, String} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {containsNode, memberName, readsOf} from '#lib/ast.ts'
import {importedMember} from '#lib/imports.ts'

const MESSAGE =
	'Type this parameter with what callers pass; only a decoder takes unknown, checking it with Schema.decodeUnknown*, Schema.is, a guard such as Predicate.hasProperty or instanceof, or returning `value is T`.'

type Callable = ESTree.Function | ESTree.ArrowFunctionExpression

function unknownParameters(parameters: readonly ESTree.Node[]) {
	return Array.filter(parameters, parameter => {
		const binding = parameter.type === 'AssignmentPattern' ? parameter.left : parameter
		return binding.type === 'Identifier' && binding.typeAnnotation?.typeAnnotation.type === 'TSUnknownKeyword'
	})
}

// Our own function: declared, bound to a name, or the body Effect.fn traces; a callback a library's call or object types is its parameter types' owner.
function owned(context: Context, node: Callable) {
	// An overloaded function's implementation is never called by its own signature; its overloads type the calls.
	if (node.type === 'FunctionDeclaration') {
		return !Array.some(context.sourceCode.ast.body, statement => {
			const declared = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement
			return declared?.type === 'TSDeclareFunction' && declared.id?.name === node.id?.name
		})
	}
	if (node.parent.type === 'VariableDeclarator') return node.parent.init === node
	return (
		node.parent.type === 'CallExpression' &&
		node.parent.callee.type === 'CallExpression' &&
		node.parent.callee.callee.type === 'MemberExpression' &&
		Option.exists(memberName(node.parent.callee.callee), name => Array.contains(['fn', 'fnUntraced'], name))
	)
}

// A guard such as Predicate.isString, Predicate.hasProperty or HttpClientError.isHttpClientError narrows what it is given.
function guard(callee: ESTree.Expression | ESTree.Super) {
	return (
		callee.type === 'MemberExpression' &&
		Option.exists(memberName(callee), member => Option.isSome(String.match(member, /^(?:is|has)[A-Z]/u)))
	)
}

// A decoder checks its input: a type predicate, a class or typeof check, a guard, or a Schema decode over the parameter. A thrown value only ever becomes a typed failure's `cause`.
function decodes(context: Context, node: Callable, parameter: ESTree.Node) {
	if (node.returnType?.typeAnnotation.type === 'TSTypePredicate') return true
	if (parameter.type !== 'Identifier' || node.body === null) return false
	const name = parameter.name
	const onlyCause = Option.exists(
		readsOf({context, name, node: node.body}),
		reads =>
			Array.isArrayNonEmpty(reads) &&
			Array.every(
				reads,
				reference =>
					reference.identifier.parent?.type === 'Property' &&
					reference.identifier.parent.value === reference.identifier &&
					reference.identifier.parent.key.type === 'Identifier' &&
					reference.identifier.parent.key.name === 'cause'
			)
	)
	return (
		onlyCause ||
		containsNode({
			context,
			matches: child =>
				(child.type === 'BinaryExpression' &&
					child.operator === 'instanceof' &&
					child.left.type === 'Identifier' &&
					child.left.name === name) ||
				(child.type === 'UnaryExpression' &&
					child.operator === 'typeof' &&
					child.argument.type === 'Identifier' &&
					child.argument.name === name) ||
				(child.type === 'CallExpression' &&
					Array.some(child.arguments, argument => argument.type === 'Identifier' && argument.name === name) &&
					(guard(child.callee) ||
						(child.callee.type === 'CallExpression' &&
							child.callee.callee.type === 'MemberExpression' &&
							importedMember({context, importedName: 'Schema', node: child.callee.callee}) &&
							Option.exists(memberName(child.callee.callee), member =>
								Array.some(['decodeUnknown', 'is', 'asserts'], prefix => String.startsWith(member, prefix))
							)))),
			node: node.body,
			throughFunctions: true
		})
	)
}

function check(context: Context, node: Callable) {
	if (!owned(context, node)) return
	for (const parameter of unknownParameters(node.params)) {
		if (!decodes(context, node, parameter)) context.report({message: MESSAGE, node: parameter})
	}
}

export const noUnknownParameter = defineRule({
	create: context => ({
		ArrowFunctionExpression: node => check(context, node),
		FunctionDeclaration: node => check(context, node),
		FunctionExpression: node => check(context, node)
	}),
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'sample.ts': `import {Schema} from 'effect'
type Port = typeof Port.Type
const Port = Schema.Int
export function readPort(input: unknown) { return Schema.decodeUnknownSync(Port)(input) }`
					}
				],
				rejected: [{'sample.ts': `export function isMissing(cause: unknown) { return cause === 404 }`}]
			}
		},
		type: 'problem'
	}
})
