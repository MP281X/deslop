import {Array, Function, Option, Predicate, String, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {matches, returnedExpression} from '#lib/ast.ts'
import {dataFirst, inertCallee, stable} from '#lib/call-shape.ts'
import {
	argumentListText,
	chain,
	directArguments,
	forwardCall,
	plainForwarding,
	schemaOperation,
	stepText,
	typeArguments,
	unparenthesized
} from '#lib/call-text.ts'
import {dual} from '#lib/effect-modules.ts'
import {effectImport, importedMember} from '#lib/imports.ts'
import {normalizePipe} from '#lib/pipe-steps.ts'

function normalizeForwarding(context: Context, node: ESTree.CallExpression) {
	const arrow = unparenthesized(node.callee)
	if (arrow.type !== 'ArrowFunctionExpression') return
	const subject = node.arguments[0]
	context.report({
		fix: fixer => {
			if (Predicate.isUndefined(subject) || subject.type === 'SpreadElement' || node.arguments.length !== 1) return []
			return pipe(
				plainForwarding(context, arrow),
				Option.filter(call => inertCallee(context, call.callee)),
				Option.match({
					onNone: () => [],
					onSome: call => [fixer.replaceText(node, forwardCall(context, call, context.sourceCode.getText(subject)))]
				})
			)
		},
		message: 'Inline this expression or extract a const instead of an immediately invoked arrow `(() => …)()`.',
		node
	})
}

function normalizeCallee(context: Context, node: ESTree.CallExpression) {
	if (node.callee.type === 'ParenthesizedExpression' && node.callee.expression.type === 'CallExpression') {
		const call = node.callee.expression
		if (
			Option.isSome(dual(context, call.callee)) ||
			(call.callee.type === 'MemberExpression' &&
				call.callee.object.type === 'Identifier' &&
				call.callee.object.name === 'Schema')
		) {
			const callee = node.callee
			context.report({
				fix: fixer => fixer.replaceText(callee, context.sourceCode.getText(call)),
				message:
					'Call `Mod.fn(subject, arg)` directly instead of currying or single-step piping so the subject type stays visible.',
				node
			})
		}
	}
}

function normalizeCurriedSchema(context: Context, node: ESTree.CallExpression) {
	if (
		node.callee.type === 'CallExpression' &&
		schemaOperation(context, node.callee.callee, ['withDecodingDefaultKey', 'withDecodingDefaultTypeKey']) &&
		node.arguments.length === 1 &&
		Predicate.isNotUndefined(node.arguments[0]) &&
		node.arguments[0].type !== 'SpreadElement'
	) {
		const subject = node.arguments[0]
		const curried = node.callee
		context.report({
			fix: fixer =>
				pipe(
					effectImport({context, fixer, name: 'pipe', node}),
					Option.map(imports => [
						...imports,
						fixer.replaceText(
							node,
							`pipe(${context.sourceCode.getText(subject)}, ${context.sourceCode.getText(curried)})`
						)
					]),
					Option.getOrElse(() => [])
				),
			message: 'Keep a curried-only schema operation as a pipeline step.',
			node
		})
	}
}

function normalizeSchemaMethod(context: Context, node: ESTree.CallExpression) {
	if (
		node.callee.type === 'CallExpression' &&
		schemaOperation(context, node.callee.callee, ['check', 'annotate']) &&
		node.arguments.length === 1
	) {
		const subject = node.arguments[0]
		const curried = node.callee
		const method = node.callee.callee.property
		if (Predicate.isUndefined(subject) || subject.type === 'SpreadElement') return
		context.report({
			fix: fixer =>
				fixer.replaceText(
					node,
					`(${context.sourceCode.getText(subject)}).${context.sourceCode.getText(method)}(${argumentListText(context, curried.arguments)})`
				),
			message: 'Refine and annotate a schema through its methods so the subject determines its type.',
			node
		})
	}
}

function normalizeCurriedDual(context: Context, node: ESTree.CallExpression) {
	if (
		node.callee.type === 'CallExpression' &&
		Option.isSome(dual(context, node.callee.callee)) &&
		node.arguments.length === 1
	) {
		const curried = node.callee
		context.report({
			fix: fixer => {
				if (
					(!stable(context, node.arguments[0] ?? node) &&
						!Array.every(curried.arguments, arg => stable(context, arg))) ||
					node.arguments[0]?.type === 'SpreadElement'
				) {
					return []
				}
				return fixer.replaceText(
					node,
					`${context.sourceCode.getText(curried.callee)}${typeArguments(context, curried)}(${argumentListText(context, directArguments(curried.callee, node.arguments, curried.arguments))})`
				)
			},
			message:
				'Call dual functions data-first (`Mod.fn(subject, arg)`), not curried then applied (`Mod.fn(arg)(subject)`).',
			node
		})
	}
}

// dataFirst already checked the import. These operators take Pipeable data, unlike Effect.forEach on an iterable.
const PIPEABLE_MODULE = matches(/^(?:Effect|Option|Result|Stream|Layer|Chunk|HashMap|HashSet)$/u)
const PIPEABLE_OPERATION = matches(
	/^(?:andThen|as|catch|drop|filter|flatMap|fromOption|fromResult|getOrElse|ignore|map|mapError|match|merge|provide|take|tap|timeout|zip)$/u
)

function pipeableStep(call: ESTree.CallExpression) {
	return (
		Predicate.isNullish(call.typeArguments) &&
		call.callee.type === 'MemberExpression' &&
		call.callee.object.type === 'Identifier' &&
		call.callee.property.type === 'Identifier' &&
		PIPEABLE_MODULE(call.callee.object.name) &&
		PIPEABLE_OPERATION(call.callee.property.name)
	)
}

function normalizeNestedSteps(context: Context, node: ESTree.CallExpression) {
	if (!dataFirst(context, node) || !dataFirst(context, node.arguments[0] ?? node)) return
	if (node.parent.type === 'CallExpression' && node.parent.arguments[0] === node && dataFirst(context, node.parent)) {
		return
	}
	const calls = chain(context, node)
	const subject = calls[0]?.arguments[0]
	if (Predicate.isUndefined(subject)) return
	// missed-pipeable-opportunity starts at three calls and suggests subject.pipe(...).
	if (calls.length >= 3 && Array.every(calls, pipeableStep)) return
	context.report({
		fix: fixer => {
			const steps = pipe(
				calls,
				Array.map(call => stepText(context, call)),
				Option.all,
				Option.getOrUndefined
			)
			if (Predicate.isUndefined(steps) || Array.isArrayNonEmpty(context.sourceCode.getCommentsInside(node))) return []
			return pipe(
				effectImport({context, fixer, name: 'pipe', node}),
				Option.map(imports => [
					...imports,
					fixer.replaceText(node, `pipe(${context.sourceCode.getText(subject)}, ${Array.join(steps, ', ')})`)
				]),
				Option.getOrElse(() => [])
			)
		},
		message: 'Two or more steps on a subject are one pipeline.',
		node
	})
}

function namedGeneratorBoundary(node: ESTree.Function | ESTree.ArrowFunctionExpression) {
	return (
		node.async ||
		node.generator ||
		Predicate.isNotNull(node.returnType) ||
		node.parent.type === 'VariableDeclarator' ||
		node.parent.type === 'Property' ||
		node.parent.type === 'PropertyDefinition' ||
		node.type === 'FunctionDeclaration' ||
		(node.type === 'FunctionExpression' && Predicate.isNotNull(node.id))
	)
}

function generatorBody(context: Context, returned: ESTree.CallExpression) {
	const generator = returned.arguments[0]
	if (
		generator?.type !== 'FunctionExpression' ||
		!generator.generator ||
		generator.async ||
		Predicate.isNotNull(generator.id) ||
		Predicate.isNull(generator.body) ||
		Array.isArrayNonEmpty(generator.params) ||
		Option.isSome(String.match(context.sourceCode.getText(generator.body), /\b(?:arguments|this)\b/u))
	) {
		return Option.none<ESTree.FunctionBody>()
	}
	return Option.some(generator.body)
}

function normalizeGenerator(context: Context, node: ESTree.Function | ESTree.ArrowFunctionExpression) {
	if (namedGeneratorBoundary(node)) return
	const returned = returnedExpression(node)
	if (returned?.type !== 'CallExpression') return
	if (
		!importedMember({context, importedName: 'Effect', node: returned.callee, propertyName: 'gen'}) ||
		returned.arguments.length !== 1 ||
		!Array.every(
			node.params,
			parameter => parameter.type === 'Identifier' && Predicate.isNotNullish(parameter.typeAnnotation)
		)
	) {
		return
	}
	Option.match(generatorBody(context, returned), {
		onNone: Function.constVoid,
		onSome: body =>
			context.report({
				fix: fixer => {
					const parameters = pipe(
						node.params,
						Array.map(parameter => context.sourceCode.getText(parameter)),
						Array.join(', ')
					)
					return fixer.replaceText(
						node,
						`Effect.fnUntraced(function* ${Option.match(Option.fromNullishOr(node.typeParameters), {onNone: Function.constant(''), onSome: type => context.sourceCode.getText(type)})}(${parameters}) ${context.sourceCode.getText(body)})`
					)
				},
				message:
					'Pass the generator to Effect.fnUntraced(function* (input) { … }); use Effect.fn("Service.method") for a traced boundary.',
				node
			})
	})
}

export const effectCallForm = defineRule({
	create: context => ({
		ArrowFunctionExpression: node => normalizeGenerator(context, node),
		CallExpression: node => {
			normalizeForwarding(context, node)
			normalizeCallee(context, node)
			normalizeCurriedSchema(context, node)
			normalizeSchemaMethod(context, node)
			normalizePipe(context, node)
			normalizeCurriedDual(context, node)
			normalizeNestedSteps(context, node)
		},
		FunctionExpression: node => normalizeGenerator(context, node)
	}),
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'sample.ts': `import {Schema} from 'effect'
export class Flight extends Schema.Class<Flight, {readonly brand: unique symbol}>('Flight')({code: Schema.String}) {
 static readonly provider = Flight.pipe(Schema.encodeKeys({code: 'flight_code'}))
}`
					},
					{
						'sample.ts': `import {Array, Struct, pipe} from 'effect'
export function pinnedTitles(notes: readonly {pinned: boolean; title: string}[]) { return pipe(notes, Array.filter(Struct.get('pinned')), Array.map(Struct.get('title'))) }`
					},
					{
						'sample.ts': `import {Effect} from 'effect'
declare const task: Effect.Effect<number>
export const transformed = task.pipe(Effect.as(1), Effect.as(2), Effect.as(3))
export const handlers = {check: (value: string) => Effect.isEffect(value)}`
					}
				],
				fixes: [
					{
						'sample.ts': `import {Array, Struct} from 'effect'
export function pinnedTitles(notes: readonly {pinned: boolean; title: string}[]) { return Array.map(Array.filter(notes, Struct.get('pinned')), Struct.get('title')) }`
					},
					{
						'sample.ts': `import {Array, pipe} from 'effect'
export function firstTwo(values: readonly number[]) { return [pipe(values, Array.take(2))] }
export function lastTwo(values: readonly number[]) { return [Array.takeRight(2)(values)] }
export function middle(values: readonly number[]) { return [Array.take(Array.drop(Array.take(values, 5), 1), 2)] }`
					},
					{
						'sample.ts': `import {Effect, Schema} from 'effect'
export type Count = typeof Count.Type
export const Count = Schema.withDecodingDefaultTypeKey<typeof Schema.Int>(Effect.succeed(30))(Schema.Int)
export type PositiveCount = typeof PositiveCount.Type
export const PositiveCount = Schema.check<typeof Schema.Finite>(Schema.isGreaterThan(0))(Schema.Finite)`
					},
					{
						'sample.ts': `import {Effect} from 'effect'
export const logged = Effect.flatMap(Effect.succeed('ready'), (state: string) => Effect.gen(function* () { yield* Effect.logDebug(state); return state }))`
					},
					{
						'sample.ts': `import {Array, pipe} from 'effect'
export function immediately(values: readonly number[]) { return [((entries: readonly number[]) => Array.take(entries, 2))(values)] }
export function parenthesized(values: readonly number[]) { return [(Array.take(2))(values)] }
export function forwarded(values: readonly number[]) { return [pipe(values, entries => Array.take(entries, 2))] }
export function closures(values: readonly number[]) { return pipe(values, entries => Array.drop(entries, 1), entries => Array.take(entries, 2)) }
export function nestedSteps(values: readonly number[]) { return pipe(values, entries => pipe(entries, Array.drop(1), Array.take(2)), Array.reverse) }`
					},
					{
						'sample.ts': `import {Schema, pipe} from 'effect'
export type Count = typeof Count.Type
export const Count = pipe(Schema.Finite, Schema.check(Schema.isGreaterThan(0)))
export type Title = typeof Title.Type
export const Title = Schema.annotate({description: 'Title'})(Schema.String)`
					},
					{
						'sample.ts': `import {pipe} from 'effect'
declare function count(values: readonly number[]): number
export function summary(values: readonly number[]) { return {count: pipe(values, count)} }`
					},
					{
						'sample.ts': `import {pipe, Array} from 'effect'
export function bounds(values: readonly number[]) { return {first: pipe(values, Array.head), last: pipe(values, Array.last)} }`
					}
				]
			}
		},
		fixable: 'code',
		type: 'problem'
	}
})
