import {Array, Option, Predicate, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {memberName, propertyKey, resolveBinding} from '#lib/ast.ts'
import {effectMethod, importedMember} from '#lib/imports.ts'
import {enclosingPipeline, laterSteps, pipeline} from '#lib/pipeline.ts'
import {isTestFile} from '#lib/test-api.ts'

const CAPTURE = ['exit', 'option', 'result']
const RECOVERY = [
	'catch',
	'catchCause',
	'ignore',
	'ignoreCause',
	'match',
	'matchCause',
	'orElseSucceed',
	'succeed',
	'sync',
	'void'
]

function operation(context: Context, node: ESTree.Node) {
	if (node.type === 'CallExpression') return effectMethod({context, node})
	if (node.type === 'MemberExpression' && importedMember({context, importedName: 'Effect', node})) {
		return memberName(node)
	}
	return Option.none<string>()
}

// A final recovery may be a bare step (Effect.result), a configured step or a direct call.
function itemOutcome(context: Context, node: ESTree.Node): Option.Option<string> {
	if (
		node.type === 'ArrowFunctionExpression' ||
		node.type === 'FunctionExpression' ||
		node.type === 'FunctionDeclaration'
	) {
		if (Predicate.isNull(node.body)) return Option.none()
		if (node.body.type !== 'BlockStatement') return itemOutcome(context, node.body)
		if (
			!pipe(
				node.body.body,
				Array.dropRight(1),
				Array.every(statement => statement.type === 'VariableDeclaration')
			)
		) {
			return Option.none()
		}
		const last = Option.getOrUndefined(Array.last(node.body.body))
		if (last?.type !== 'ReturnStatement' || Predicate.isNull(last.argument)) return Option.none()
		return itemOutcome(context, last.argument)
	}
	const chain = Option.getOrUndefined(pipeline(context, node))
	if (Predicate.isNotUndefined(chain)) {
		return pipe(
			chain.steps,
			Array.findLast(step => !Option.contains(operation(context, step), 'map')),
			Option.flatMap(step => operation(context, step))
		)
	}
	if (node.type === 'CallExpression' && Option.contains(effectMethod({context, node}), 'fnUntraced')) {
		return Option.flatMap(Array.last(node.arguments), step => operation(context, step))
	}
	return operation(context, node)
}

function batchOptions(context: Context, node: ESTree.CallExpression) {
	const options = Option.getOrUndefined(
		Option.map(Array.last(node.arguments), argument => resolveBinding(context, argument))
	)
	const configured = options?.type === 'ObjectExpression'
	const fields = configured ? options.properties : []
	const callback = node.arguments[node.arguments.length - (configured ? 2 : 1)]
	return {
		concurrent: Array.some(
			fields,
			field =>
				Option.contains(propertyKey(field), 'concurrency') &&
				field.type === 'Property' &&
				field.value.type === 'Literal' &&
				(field.value.value === 'unbounded' || (Predicate.isNumber(field.value.value) && field.value.value > 1))
		),
		discard: Array.some(
			fields,
			field =>
				Option.contains(propertyKey(field), 'discard') &&
				field.type === 'Property' &&
				field.value.type === 'Literal' &&
				field.value.value === true
		),
		outcome: Predicate.isUndefined(callback)
			? Option.none<string>()
			: itemOutcome(context, resolveBinding(context, callback))
	}
}

// andThen accepts either a callback that reads the results or a replacement effect.
function replacesResults(context: Context, consumer: ESTree.Node) {
	if (consumer.type !== 'CallExpression' || !Option.contains(effectMethod({context, node: consumer}), 'andThen')) {
		return false
	}
	return Option.exists(Array.last(consumer.arguments), argument => {
		const step = resolveBinding(context, argument)
		return Option.exists(operation(context, step), name =>
			step.type === 'CallExpression'
				? Array.contains(['fail', 'gen', 'log', 'logInfo', 'sleep', 'succeed', 'sync'], name)
				: name === 'void'
		)
	})
}

// An unconsumed result can be lost in the batch itself, its next pipe step or its caller.
function consumption(context: Context, node: ESTree.CallExpression) {
	const next = Option.getOrUndefined(Array.head(laterSteps(context, node)))
	const batch = Option.match(enclosingPipeline(context, node), {onNone: () => node, onSome: chain => chain.node})
	const direct =
		batch.parent.type === 'CallExpression' && batch.parent.arguments[0] === batch ? batch.parent : undefined
	const consumer = next ?? direct
	const method = Predicate.isUndefined(consumer) ? Option.none<string>() : operation(context, consumer)
	const yielded =
		Predicate.isUndefined(next) && batch.parent.type === 'YieldExpression' ? batch.parent.parent : undefined
	return {
		discard:
			yielded?.type === 'ExpressionStatement' ||
			Option.exists(method, name => Array.contains(['as', 'asVoid', 'ignore', 'ignoreCause'], name)) ||
			(Predicate.isNotUndefined(consumer) && replacesResults(context, consumer)) ||
			(Predicate.isNotUndefined(consumer) &&
				importedMember({
					context,
					importedName: 'Stream',
					node: consumer.type === 'CallExpression' ? consumer.callee : consumer,
					propertyName: 'runDrain'
				})),
		ignored: Option.exists(method, name => Array.contains(['ignore', 'ignoreCause', 'option'], name)),
		onlySuccesses:
			yielded?.type === 'VariableDeclarator' &&
			yielded.id.type === 'ArrayPattern' &&
			Predicate.isNullish(yielded.id.elements[1])
	}
}

export const isolateItemFailure = defineRule({
	create: context => {
		if (isTestFile(context)) return {}
		return {
			CallExpression: node => {
				const method = effectMethod({context, node})
				const partition = Option.contains(method, 'partition')
				if (
					!partition &&
					!Option.contains(method, 'forEach') &&
					!importedMember({context, importedName: 'Stream', node: node.callee, propertyName: 'mapEffect'})
				) {
					return
				}
				const use = consumption(context, node)
				const batch = batchOptions(context, node)
				if (partition || Option.exists(batch.outcome, name => Array.contains(CAPTURE, name))) {
					if (batch.discard || use.discard || (partition && use.onlySuccesses)) {
						context.report({
							message: 'Use the captured failures or log each failed item before discarding the batch results.',
							node
						})
					}
					return
				}
				// A serial operation may need to fail as a unit. Ignoring the whole batch still skips later items.
				if (
					(batch.concurrent || use.ignored) &&
					!Option.exists(batch.outcome, name => Array.contains(RECOVERY, name))
				) {
					context.report({
						message:
							'Handle failure per item so its siblings run. Keep both outputs of Effect.partition or log each failure inside the callback.',
						node
					})
				}
			}
		}
	},
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'sample.ts': `import {Effect} from 'effect'
declare function send(device: string): Effect.Effect<void, string>
export const sent = Effect.forEach(['a', 'b'], device => Effect.result(send(device)), {concurrency: 'unbounded'})`
					}
				],
				rejected: [
					{
						'sample.ts': `import {Effect} from 'effect'
declare function send(device: string): Effect.Effect<void, string>
export const sent = Effect.forEach(['a', 'b'], device => send(device), {concurrency: 'unbounded'})`
					}
				]
			}
		},
		type: 'problem'
	}
})
