import {Array, Option, Predicate, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree, Fixer} from 'vite-plus/lint/plugins'

import {memberName, variableFromScope} from '#lib/ast.ts'
import {effectImport, isImportBinding} from '#lib/imports.ts'
import {pipeline, removeSpecifier} from '#lib/pipeline.ts'
import type {Pipeline} from '#lib/pipeline.ts'

const PIPEABLE = ['Effect', 'Layer', 'Schedule', 'Sink', 'Stream']

// Steps that build one of these values from plain data, so the subject they take has no pipe method.
const FROM_DATA = [
	'Effect.all',
	'Effect.die',
	'Effect.every',
	'Effect.exists',
	'Effect.fail',
	'Effect.filter',
	'Effect.findFirst',
	'Effect.fn',
	'Effect.fnUntraced',
	'Effect.forEach',
	'Effect.fromNullishOr',
	'Effect.fromOption',
	'Effect.fromResult',
	'Effect.gen',
	'Effect.partition',
	'Effect.promise',
	'Effect.reduce',
	'Effect.succeed',
	'Effect.succeedSome',
	'Effect.suspend',
	'Effect.sync',
	'Effect.try',
	'Effect.tryPromise',
	'Effect.validate',
	'Layer.succeed',
	'Layer.sync',
	'Schedule.duration',
	'Schedule.exponential',
	'Schedule.fibonacci',
	'Schedule.fixed',
	'Schedule.recurs',
	'Schedule.spaced',
	'Schedule.windowed',
	'Stream.die',
	'Stream.fail',
	'Stream.fromArray',
	'Stream.fromAsyncIterable',
	'Stream.fromIterable',
	'Stream.fromPubSub',
	'Stream.fromQueue',
	'Stream.fromReadableStream',
	'Stream.make',
	'Stream.succeed',
	'Stream.sync'
]

// A member read or call never needs parentheses as a receiver; anything looser binds wrong before `.pipe`.
const RECEIVERS = ['CallExpression', 'Identifier', 'MemberExpression', 'ParenthesizedExpression', 'ThisExpression']

function stepCallee(node: ESTree.Node) {
	if (node.type === 'CallExpression') return node.callee
	return node
}

function stepName(context: Context, node: ESTree.Node) {
	const callee = stepCallee(node)
	if (
		callee.type !== 'MemberExpression' ||
		callee.object.type !== 'Identifier' ||
		!isImportBinding({context, node: callee.object, source: /^effect(?:\/|$)/u})
	) {
		return Option.none<{module: string; name: string}>()
	}
	const module = callee.object.name
	return Option.map(memberName(callee), name => ({module, name}))
}

// A step from any of Effect's modules applies to one of Effect's values or to plain data, never to another library's object.
export function effectModuleStep(context: Context, node: ESTree.Node) {
	return Option.isSome(stepName(context, node))
}

// The first step of an Effect, Stream, Layer, Schedule or Sink pipeline takes one of those values, which has its own pipe method.
export function pipeableSubject(context: Context, first: ESTree.Node) {
	return Option.exists(
		stepName(context, first),
		step => Array.contains(PIPEABLE, step.module) && !Array.contains(FROM_DATA, `${step.module}.${step.name}`)
	)
}

export function receiverText(context: Context, node: ESTree.Node) {
	const source = context.sourceCode.getText(node)
	if (Array.contains(RECEIVERS, node.type)) return source
	return `(${source})`
}

function commentText(comment: ESTree.Comment) {
	if (comment.type === 'Line') return `\n//${comment.value}\n`
	return `\n/*${comment.value}*/\n`
}

// Comments between the call's opening and its first step that the subject does not own, kept on their own lines before the first step.
function looseComments(context: Context, input: {end: number; start: number; subject: ESTree.Node}) {
	return pipe(
		context.sourceCode.getAllComments(),
		Array.filter(
			comment =>
				comment.range[0] >= input.start &&
				comment.range[1] <= input.end &&
				(comment.range[1] <= input.subject.range[0] || comment.range[0] >= input.subject.range[1])
		),
		Array.map(commentText),
		Array.join('')
	)
}

function rewrite(context: Context, piped: Pipeline, fixer: Fixer, opening: string) {
	const first = piped.steps[0]
	if (first === undefined) return []
	const start = piped.node.range[0]
	return [
		fixer.replaceTextRange(
			[start, first.range[0]],
			`${opening}${looseComments(context, {end: first.range[0], start, subject: piped.subject})}`
		)
	]
}

export const pipeForm = defineRule({
	create: context => ({
		CallExpression: node => {
			const piped = Option.getOrUndefined(pipeline(context, node))
			if (piped === undefined || Predicate.isNotNullish(piped.node.typeArguments)) return
			const [first, ...rest] = piped.steps
			// One step is a plain call, which effect-call-form owns.
			if (first === undefined || (Array.isArrayEmpty(rest) && effectModuleStep(context, first))) return
			const pipeable = pipeableSubject(context, first)
			if (pipeable && !piped.method) {
				context.report({
					fix: fixer => rewrite(context, piped, fixer, `${receiverText(context, piped.subject)}.pipe(`),
					message: 'Pipe an Effect, Stream, Layer, Schedule or Sink through its own method: subject.pipe(…steps).',
					node
				})
			}
			if (!pipeable && piped.method) {
				context.report({
					fix: fixer => {
						// Another library's pipe method, such as a Node stream's, is not Effect's pipe.
						if (!Array.every(piped.steps, step => effectModuleStep(context, step))) return []
						return Option.match(effectImport({context, fixer, name: 'pipe', node}), {
							onNone: () => [],
							onSome: imports => [
								...imports,
								...rewrite(context, piped, fixer, `pipe(${context.sourceCode.getText(piped.subject)}, `)
							]
						})
					},
					message:
						"Pipe plain data through Effect's pipe(subject, …steps); only an Effect, Stream, Layer, Schedule or Sink uses its .pipe method.",
					node
				})
			}
		},
		// Moving the last pipeline to its method leaves Effect's pipe unread.
		ImportSpecifier: node => {
			if (
				node.importKind === 'type' ||
				node.parent.type !== 'ImportDeclaration' ||
				node.parent.importKind === 'type' ||
				node.parent.source.value !== 'effect' ||
				node.imported.type !== 'Identifier' ||
				node.imported.name !== 'pipe' ||
				Option.exists(variableFromScope({name: node.local.name, scope: context.sourceCode.getScope(node)}), variable =>
					Array.isArrayNonEmpty(variable.references)
				)
			) {
				return
			}
			context.report({
				fix: fixer => removeSpecifier({context, fixer, specifier: node}),
				message: "Remove the unread pipe import; nothing pipes through Effect's pipe here.",
				node
			})
		}
	}),
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'sample.ts': `import {Array, Effect, Function, Option, String, pipe} from 'effect'
export const doubled = Effect.succeed(2).pipe(Effect.map(value => value * 2), Effect.withSpan('Sample.doubled'))
export function label(name: Option.Option<string>) { return pipe(name, Option.map(String.trim), Option.getOrElse(Function.constant('Untitled'))) }
export function doubledAll(values: readonly number[]) { return pipe(values, Effect.forEach(value => Effect.succeed(value * 2), {concurrency: 1}), Effect.map(Array.length)) }`
					}
				],
				fixes: [
					{
						'sample.ts': `import {Effect, pipe} from 'effect'
export const doubled = pipe(
	Effect.succeed(2),
	// The span names the work for the trace view.
	Effect.map(value => value * 2),
	Effect.withSpan('Sample.doubled')
)`
					},
					{
						'sample.ts': `import {Function, Option, String} from 'effect'
export function label(name: Option.Option<string>) { return name.pipe(Option.map(String.trim), Option.getOrElse(Function.constant('Untitled'))) }`
					}
				]
			}
		},
		fixable: 'code',
		type: 'suggestion'
	}
})
