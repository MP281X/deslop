import {Array, Option, Predicate} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {memberName, propertyKey, resolveBinding, variableOf} from '#lib/ast.ts'
import {importedMember, isImportBinding} from '#lib/imports.ts'

// Effect's Span API takes its times in bigint nanoseconds, so currentTimeNanos stays for spans.
const EPOCH_READS = ['currentTimeMillis', 'currentTimeMillisUnsafe']

// Each of these takes nothing numeric but its delay; a schedule's growth factor comes after its base delay.
const DELAYS = [
	{module: 'Effect', names: ['delay', 'sleep', 'timeout', 'timeoutOption']},
	{module: 'Schedule', names: ['during', 'duration', 'exponential', 'fibonacci', 'fixed', 'spaced', 'windowed']},
	{module: 'Stream', names: ['debounce', 'tick']}
]

const NUMBER_SCHEMAS = ['Finite', 'Int', 'Natural', 'NonNegativeInt', 'Number', 'PositiveInt']

// A field named for a moment: `createdAt`, `since`, `until`, `expires`, `deadline`.
const INSTANT = /(?:[a-z]At|^since|^until|^expires|^deadline)$/u

// SQL stores an instant as epoch milliseconds, so a module that imports it reads the number it binds instead of a DateTime it converts at once.
function sqlBoundary(context: Context, node: ESTree.MemberExpression) {
	return (
		importedMember({context, importedName: 'Clock', node, propertyName: 'currentTimeMillis'}) &&
		Array.some(
			context.sourceCode.ast.body,
			statement => statement.type === 'ImportDeclaration' && statement.source.value === 'effect/sql'
		)
	)
}

function numeric(context: Context, node: ESTree.Node): boolean {
	const value = resolveBinding(context, node)
	if (value.type === 'Literal') return Predicate.isNumber(value.value)
	if (value.type === 'UnaryExpression') return value.operator === '-' && numeric(context, value.argument)
	if (value.type === 'BinaryExpression') {
		return (
			Array.contains(['*', '+', '-', '/'], value.operator) &&
			value.left.type !== 'PrivateIdentifier' &&
			numeric(context, value.left) &&
			numeric(context, value.right)
		)
	}
	return false
}

function delayCallee(context: Context, callee: ESTree.Expression) {
	if (
		Array.some(DELAYS, delays =>
			Array.some(delays.names, propertyName =>
				importedMember({context, importedName: delays.module, node: callee, propertyName})
			)
		)
	) {
		return true
	}
	return (
		callee.type === 'MemberExpression' &&
		callee.object.type === 'Identifier' &&
		Option.contains(memberName(callee), 'adjust') &&
		isImportBinding({context, importedName: 'TestClock', node: callee.object, source: 'effect/testing'})
	)
}

function delayArguments(context: Context, node: ESTree.CallExpression, callee: ESTree.Expression) {
	if (!delayCallee(context, callee)) return []
	// effecttsgo/effect-sleep-zero-to-yield-now owns this scheduler yield.
	if (
		node.arguments[0]?.type === 'Literal' &&
		node.arguments[0].value === 0 &&
		importedMember({context, importedName: 'Effect', node: callee, propertyName: 'sleep'})
	) {
		return []
	}
	if (
		Array.some(['exponential', 'fibonacci'], propertyName =>
			importedMember({context, importedName: 'Schedule', node: callee, propertyName})
		)
	) {
		return Array.take(node.arguments, 1)
	}
	return node.arguments
}

// Options such as Stream.throttle({duration}) and Effect.timeoutOrElse({duration}) name their delay.
function durationOption(context: Context, node: ESTree.CallExpression, callee: ESTree.Expression) {
	if (!Array.some(DELAYS, delays => importedMember({context, importedName: delays.module, node: callee}))) {
		return []
	}
	return Array.flatMap(node.arguments, argument =>
		argument.type === 'ObjectExpression'
			? Array.flatMap(argument.properties, property =>
					property.type === 'Property' && Option.contains(propertyKey(property), 'duration') ? [property.value] : []
				)
			: []
	)
}

// A number schema, bare or wrapped as in Schema.NullOr(Schema.Int).
function numberSchema(context: Context, node: ESTree.Expression): boolean {
	if (node.type === 'CallExpression') {
		const [inner] = node.arguments
		return (
			node.arguments.length === 1 &&
			Predicate.isNotUndefined(inner) &&
			inner.type !== 'SpreadElement' &&
			node.callee.type !== 'Super' &&
			importedMember({context, importedName: 'Schema', node: node.callee}) &&
			numberSchema(context, inner)
		)
	}
	return Array.some(NUMBER_SCHEMAS, propertyName =>
		importedMember({context, importedName: 'Schema', node, propertyName})
	)
}

function globalDate(context: Context, node: ESTree.Expression) {
	return (
		node.type === 'Identifier' &&
		node.name === 'Date' &&
		!Option.exists(variableOf(context, node), variable => Array.isArrayNonEmpty(variable.defs))
	)
}

export const timeAsDateTime = defineRule({
	create: context => ({
		CallExpression: node => {
			if (node.callee.type === 'Super') return
			for (const argument of [
				...delayArguments(context, node, node.callee),
				...durationOption(context, node, node.callee)
			]) {
				if (numeric(context, argument)) {
					context.report({
						message:
							'A delay is a Duration: write it with a Duration constructor such as Duration.seconds(5), never as milliseconds.',
						node: argument
					})
				}
			}
		},
		MemberExpression: node => {
			if (Option.exists(memberName(node), name => Array.contains(EPOCH_READS, name))) {
				if (!sqlBoundary(context, node)) {
					context.report({
						message:
							'An instant is a DateTime: read it with DateTime.now, and time a step with Effect.timed, which gives a Duration. Only a module that binds it into SQL may read Clock.currentTimeMillis.',
						node
					})
				}
				return
			}
			// The Effect compiler's global-date diagnostic owns Date.now() and new Date().
			if (globalDate(context, node.object) && !Option.contains(memberName(node), 'now')) {
				context.report({
					message:
						'An instant is a DateTime: build a fixed one with DateTime.makeUnsafe, a parsed one with DateTime.make.',
					node
				})
			}
		},
		ObjectExpression: node => {
			for (const property of node.properties) {
				if (
					property.type === 'Property' &&
					Option.exists(propertyKey(property), name => INSTANT.test(name)) &&
					numberSchema(context, property.value)
				) {
					context.report({
						message:
							'An instant decodes to a DateTime: use Schema.DateTimeUtcFromMillis, which still encodes to the stored int.',
						node: property.value
					})
				}
			}
		}
	}),
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'sample.ts': `import {DateTime, Duration, Effect, Schema} from 'effect'
export class Note extends Schema.Class<Note, {readonly brand: unique symbol}>('Note')({createdAt: Schema.DateTimeUtcFromMillis}) {}
export const stale = Effect.gen(function* () {
	const now = yield* DateTime.now
	yield* Effect.sleep(Duration.seconds(5))
	return DateTime.addDuration(now, Duration.minutes(1))
})`
					}
				],
				rejected: [
					{
						'sample.ts': `import {Clock, Effect, Schema} from 'effect'
export type Note = typeof Note.Type
export const Note = Schema.Struct({createdAt: Schema.Int})
export const stale = Effect.gen(function* () {
	const now = yield* Clock.currentTimeMillis
	yield* Effect.sleep(5000)
	return now + Date.parse('2026-01-01')
})`
					}
				]
			}
		},
		type: 'problem'
	}
})
