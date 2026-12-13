import {Array, Equivalence, Function, Option, Predicate, String, Struct, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree, Reference, Variable} from 'vite-plus/lint/plugins'

import {bindingName, matches, variableFromScope} from '#lib/ast.ts'
import {effectImport, importedMember} from '#lib/imports.ts'

// Not boolean: without its annotation, `return part.type === 'text'` is inferred as a type predicate that narrows callers.
const KEYWORD_TYPES = ['TSBigIntKeyword', 'TSNumberKeyword', 'TSStringKeyword']

export type FunctionNode = ESTree.ArrowFunctionExpression | ESTree.Function

function elementType(node: ESTree.TSType) {
	if (node.type === 'TSArrayType') return Option.some(node.elementType)
	if (node.type === 'TSTypeReference' && node.typeName.type === 'Identifier' && node.typeName.name === 'Array') {
		return Option.fromNullishOr(node.typeArguments?.params[0])
	}
	return Option.none()
}

function boundName(node: FunctionNode) {
	if (
		node.parent.type === 'CallExpression' &&
		node.parent.parent.type === 'VariableDeclarator' &&
		node.parent.parent.id.type === 'Identifier'
	) {
		return Option.some(node.parent.parent.id.name)
	}
	return bindingName(node)
}

// `read.name` reads a property, and TypeScript infers it without the return type.
function propertyRead(reference: Reference) {
	return (
		reference.identifier.parent.type === 'MemberExpression' &&
		reference.identifier.parent.object === reference.identifier &&
		!(
			reference.identifier.parent.parent.type === 'CallExpression' &&
			reference.identifier.parent.parent.callee === reference.identifier.parent
		)
	)
}

// TypeScript cannot infer a function that reaches itself directly or through a chain of other functions.
function reaches(input: {context: Context; nodes: ESTree.Node[]; targets: Variable[]; visited: Variable[]}): boolean {
	const reached = pipe(
		input.nodes,
		Array.flatMap(node => {
			const scope = input.context.sourceCode.getScope(node)
			return Array.filter(
				[scope, ...scope.childScopes],
				child => child.block.range[0] >= node.range[0] && child.block.range[1] <= node.range[1]
			)
		}),
		Array.flatMap(Struct.get('through')),
		Array.filter(reference => !propertyRead(reference)),
		Array.flatMap(reference => Option.toArray(Option.fromNullishOr(reference.resolved))),
		Array.dedupeWith(Equivalence.strictEqual())
	)
	const known = Array.containsWith(Equivalence.strictEqual<Variable>())
	if (Array.some(reached, variable => known(input.targets, variable))) return true
	const next = Array.filter(reached, variable => !known(input.visited, variable))
	if (Array.isArrayEmpty(next)) return false
	return reaches({
		...input,
		nodes: pipe(
			next,
			Array.flatMap(Struct.get('defs')),
			Array.filter(definition => definition.type === 'FunctionName' || definition.type === 'Variable'),
			Array.map(Struct.get('node'))
		),
		visited: Array.appendAll(input.visited, next)
	})
}

function selfMethodCall(input: {context: Context; node: FunctionNode}) {
	if (input.node.parent.type !== 'MethodDefinition' || input.node.parent.key.type !== 'Identifier') return false
	return matches(new RegExp(`\\bthis\\.${String.replaceAll(input.node.parent.key.name, '$', '\\$')}\\(`, 'u'))(
		input.context.sourceCode.getText(input.node)
	)
}

function recursive(input: {context: Context; node: FunctionNode}) {
	const scope = input.context.sourceCode.getScope(input.node)
	// A named function expression also reaches itself through its own name.
	const targets = pipe(
		[boundName(input.node), Option.fromNullishOr(input.node.id?.name)],
		Array.getSomes,
		Array.flatMap(name => Option.toArray(variableFromScope({name, scope}))),
		Array.dedupeWith(Equivalence.strictEqual())
	)
	return (
		selfMethodCall(input) ||
		(Array.isArrayNonEmpty(targets) && reaches({context: input.context, nodes: [input.node], targets, visited: []}))
	)
}

// An exported function's return type is its public contract: it can widen what inference would narrow, as `(): string` over a constant. A binding is exported where it is declared, by `export {name}` or by `export default name`.
function exported(context: Context, node: FunctionNode) {
	if (node.parent.type === 'ExportNamedDeclaration' || node.parent.type === 'ExportDefaultDeclaration') return true
	return pipe(
		boundName(node),
		Option.flatMap(name => variableFromScope({name, scope: context.sourceCode.getScope(node)})),
		Option.exists(
			variable =>
				Array.some(
					variable.defs,
					definition =>
						definition.node.parent?.type === 'ExportNamedDeclaration' ||
						definition.node.parent?.parent?.type === 'ExportNamedDeclaration'
				) ||
				Array.some(
					variable.references,
					reference =>
						reference.identifier.parent.type === 'ExportSpecifier' ||
						reference.identifier.parent.type === 'ExportDefaultDeclaration'
				)
		)
	)
}

export function redundantReturnAnnotation(context: Context, node: FunctionNode) {
	return (
		Predicate.isNotNullish(node.returnType) &&
		!exported(context, node) &&
		Predicate.isNotNull(node.body) &&
		node.returnType.typeAnnotation.type !== 'TSTypePredicate' &&
		!(
			node.parent.type === 'CallExpression' &&
			importedMember({context, importedName: 'Schema', node: node.parent.callee, propertyName: 'suspend'})
		) &&
		!recursive({context, node})
	)
}

export const noRedundantAnnotation = defineRule({
	create: context => {
		function check(node: FunctionNode) {
			if (!redundantReturnAnnotation(context, node) || Predicate.isNullish(node.returnType)) return
			const returnType = node.returnType
			context.report({
				// Inference widens a returned literal back to these keyword types; any other annotation can be the contextual type that returned objects and callbacks need.
				fix: fixer => {
					if (!Array.contains(KEYWORD_TYPES, returnType.typeAnnotation.type)) return []
					return fixer.remove(returnType)
				},
				message: 'Drop the return type and let inference supply it; check a returned object with satisfies.',
				node: returnType
			})
		}
		return {
			ArrowFunctionExpression: check,
			CallExpression: node => {
				const argument = node.arguments[0]
				const types = node.typeArguments
				const type = types?.params[0]
				if (
					node.arguments.length !== 1 ||
					types?.params.length !== 1 ||
					argument?.type !== 'Literal' ||
					Predicate.isNullish(type)
				) {
					return
				}
				if (
					!Array.some(['MutableRef', 'Ref', 'SubscriptionRef'], importedName =>
						importedMember({context, importedName, node: node.callee, propertyName: 'make'})
					)
				) {
					return
				}
				if (
					(Predicate.isString(argument.value) && type.type === 'TSStringKeyword') ||
					(Predicate.isNumber(argument.value) && type.type === 'TSNumberKeyword') ||
					(Predicate.isBoolean(argument.value) && type.type === 'TSBooleanKeyword')
				) {
					context.report({
						fix: fixer => fixer.remove(types),
						message: 'Drop the state type; its initializer supplies it.',
						node: type
					})
				}
			},
			FunctionDeclaration: check,
			FunctionExpression: check,
			VariableDeclarator: node => {
				const annotation = node.id.typeAnnotation
				const init = node.init
				if (
					init?.type !== 'ArrayExpression' ||
					Array.isArrayNonEmpty(init.elements) ||
					Predicate.isNullish(annotation)
				) {
					return
				}
				Option.match(elementType(annotation.typeAnnotation), {
					onNone: Function.constUndefined,
					onSome: element =>
						context.report({
							fix: fixer =>
								pipe(
									effectImport({context, fixer, name: 'Array', node}),
									Option.map(imports => [
										...imports,
										fixer.remove(annotation),
										fixer.replaceText(init, `Array.empty<${context.sourceCode.getText(element)}>()`)
									]),
									Option.getOrElse(() => [])
								),
							message: 'Write Array.empty<T>(); its initializer supplies the collection type.',
							node: annotation
						})
				})
			}
		}
	},
	meta: {
		docs: {
			examples: {
				accepted: [
					{'sample.ts': 'export function doubleOf(value: number) { return value * 2 }'},
					{
						'sample.ts':
							"const PREFIX = 'note'\nexport function prefixOf(count: number): string { if (count > 1) return 'notes'; return PREFIX }\nexport const plural = `${PREFIX}s`"
					},
					{
						'sample.ts':
							"const PREFIX = 'note'\nfunction prefixOf(count: number): string { if (count > 1) return `${PREFIX}s`; return PREFIX }\nexport {prefixOf}"
					}
				],
				fixes: [
					{
						'sample.ts':
							'function doubleOf(value: number): number { return value * 2 }\nexport const doubled = [doubleOf(2), doubleOf(3)]'
					},
					{'sample.ts': `export const ids: string[] = []`}
				]
			}
		},
		fixable: 'code',
		type: 'problem'
	}
})
