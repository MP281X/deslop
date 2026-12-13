import {Array, Option, Predicate, String} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {containsNode, memberName, readsOf} from '#lib/ast.ts'
import {effectFunctionBody, importedMember} from '#lib/imports.ts'

const MESSAGE =
	'Type this parameter with what callers pass; only a decoder takes unknown, checking it with Schema.decodeUnknown*, Schema.is, a guard such as Predicate.hasProperty or instanceof, or returning `value is T`.'

type Callable = ESTree.Function | ESTree.ArrowFunctionExpression

// Our own function: declared, bound to a name, or the body Effect.fn or Effect.fnUntraced defines; a callback a library's call or object types is its parameter types' owner.
function owned(context: Context, node: Callable) {
	// An overloaded function's implementation is never called by its own signature; its overloads type the calls.
	if (node.type === 'FunctionDeclaration') {
		return !Array.some(context.sourceCode.ast.body, statement => {
			const declared = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement
			return declared?.type === 'TSDeclareFunction' && declared.id?.name === node.id?.name
		})
	}
	if (node.parent.type === 'VariableDeclarator') return node.parent.init === node
	return effectFunctionBody(context, node)
}

// A guard such as Predicate.isString, Predicate.hasProperty or HttpClientError.isHttpClientError narrows what it is given.
function guard(callee: ESTree.Expression | ESTree.Super) {
	return (
		callee.type === 'MemberExpression' &&
		Option.exists(memberName(callee), member => Option.isSome(String.match(member, /^(?:is|has)[A-Z]/u)))
	)
}

function namesFailure(node: ESTree.Node) {
	if (node.type === 'Identifier') return String.endsWith(node.name, 'Error')
	return node.type === 'MemberExpression' && Option.exists(memberName(node), String.endsWith('Error'))
}

// Schema.is, Schema.decodeUnknown* or Schema.asserts over a schema.
function schemaCheck(context: Context, callee: ESTree.Expression | ESTree.Super) {
	return (
		callee.type === 'CallExpression' &&
		callee.callee.type === 'MemberExpression' &&
		importedMember({context, importedName: 'Schema', node: callee.callee}) &&
		Option.exists(memberName(callee.callee), member =>
			Array.some(['decodeUnknown', 'is', 'asserts'], prefix => String.startsWith(member, prefix))
		)
	)
}

// A check of a failure: instanceof or Schema.is of an …Error class, a guard such as isHttpClientError, Predicate.isTagged or Predicate.isError.
function failureCheck(context: Context, child: ESTree.Node, name: string) {
	if (child.type === 'BinaryExpression') {
		return (
			child.operator === 'instanceof' &&
			child.left.type === 'Identifier' &&
			child.left.name === name &&
			namesFailure(child.right)
		)
	}
	return (
		child.type === 'CallExpression' &&
		Array.some(child.arguments, argument => argument.type === 'Identifier' && argument.name === name) &&
		((child.callee.type === 'MemberExpression' &&
			Option.exists(memberName(child.callee), member =>
				Option.isSome(String.match(member, /^is\w*Error$|^isTagged$/u))
			)) ||
			(schemaCheck(context, child.callee) &&
				child.callee.type === 'CallExpression' &&
				Array.some(child.callee.arguments, namesFailure)))
	)
}

// What a failure's `cause` key holds: the value itself, or the value inside Option.some.
function causeValue(context: Context, node: ESTree.Node): boolean {
	if (Predicate.isNull(node.parent)) return false
	if (
		node.parent.type === 'CallExpression' &&
		node.parent.arguments.length === 1 &&
		node.parent.arguments[0] === node &&
		node.parent.callee.type !== 'Super' &&
		importedMember({context, importedName: 'Option', node: node.parent.callee, propertyName: 'some'})
	) {
		return causeValue(context, node.parent)
	}
	return (
		node.parent.type === 'Property' &&
		node.parent.value === node &&
		node.parent.key.type === 'Identifier' &&
		node.parent.key.name === 'cause'
	)
}

// The parameter itself, or the parameter with a nullish fallback, as `decode(input ?? {})` passes it.
function passes(argument: ESTree.Node, name: string): boolean {
	if (argument.type === 'LogicalExpression' && argument.operator === '??') return passes(argument.left, name)
	return argument.type === 'Identifier' && argument.name === name
}

// A decoder checks its input: a type predicate, a class or typeof check, a guard, or a Schema decode over the parameter. A thrown value only ever becomes a typed failure's `cause`. A function that sorts failures is no decoder: it names them `error`, `cause` or `failure`, or checks for one.
function decodes(context: Context, node: Callable, parameter: ESTree.Node) {
	if (node.returnType?.typeAnnotation.type === 'TSTypePredicate') return Option.none()
	if (parameter.type !== 'Identifier' || Predicate.isNull(node.body)) return Option.some(MESSAGE)
	const name = parameter.name
	if (
		Option.exists(
			readsOf({context, name, node: node.body}),
			reads =>
				Array.isArrayNonEmpty(reads) && Array.every(reads, reference => causeValue(context, reference.identifier))
		)
	) {
		return Option.none()
	}
	if (
		Array.contains(['cause', 'error', 'failure'], name) ||
		containsNode({
			context,
			matches: child => failureCheck(context, child, name),
			node: node.body,
			throughFunctions: true
		})
	) {
		return Option.some(
			'A function that sorts failures takes the union of failures its callers pass, so a field whose type changes stops compiling instead of silently not matching: type this parameter with that union.'
		)
	}
	return containsNode({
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
				Array.some(child.arguments, argument => passes(argument, name)) &&
				(guard(child.callee) || schemaCheck(context, child.callee))),
		node: node.body,
		throughFunctions: true
	})
		? Option.none()
		: Option.some(MESSAGE)
}

function check(context: Context, node: Callable) {
	if (!owned(context, node)) return
	for (const parameter of node.params) {
		const binding = parameter.type === 'AssignmentPattern' ? parameter.left : parameter
		if (binding.type === 'Identifier' && binding.typeAnnotation?.typeAnnotation.type === 'TSUnknownKeyword') {
			const message = Option.getOrUndefined(decodes(context, node, parameter))
			if (Predicate.isNotUndefined(message)) context.report({message, node: parameter})
		}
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
export type Port = typeof Port.Type
export const Port = Schema.Int
export function readPort(input: unknown) { return Schema.decodeUnknownEffect(Port)(input) }`
					},
					{
						'sample.ts': `import {Schema} from 'effect'
export class MissingError extends Schema.TaggedError<MissingError, {readonly brand: unique symbol}>()('MissingError', {status: Schema.Int}) {}
export function isMissing(failure: MissingError) { return failure.status === 404 }`
					},
					{
						'sample.ts': `import {Schema} from 'effect'
export type Options = typeof Options.Type
export const Options = Schema.Record(Schema.String, Schema.String)
export function readOptions(input: unknown) { return Schema.decodeUnknownEffect(Options)(input ?? {}) }`
					},
					{
						'sample.ts': `import {Option, Schema} from 'effect'
export class ReadError extends Schema.TaggedError<ReadError, {readonly brand: unique symbol}>()('ReadError', {cause: Schema.OptionFromOptional(Schema.Defect())}) {}
export function readError(thrown: unknown) { return ReadError.make({cause: Option.some(thrown)}) }`
					}
				],
				rejected: [
					{'sample.ts': `export function isMissing(status: unknown) { return status === 404 }`},
					{
						'sample.ts': `import {Effect} from 'effect'
export const isMissing = Effect.fn('isMissing')(function* (status: unknown) { return yield* Effect.succeed(status === 404) })`
					},
					{
						'sample.ts': `import {Effect} from 'effect'
const isMissing = Effect.fnUntraced(function* (status: unknown) { return yield* Effect.succeed(status === 404) })
export const missing = isMissing(404)`
					},
					{
						'sample.ts': `import {Schema} from 'effect'
export class MissingError extends Schema.TaggedError<MissingError, {readonly brand: unique symbol}>()('MissingError', {status: Schema.Int}) {}
export function isMissing(failure: unknown) { return Schema.is(MissingError)(failure) && failure.status === 404 }`
					}
				]
			}
		},
		type: 'problem'
	}
})
