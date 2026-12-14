import {Number, Array, Function, Option, Predicate, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {
	childNodes,
	containsNode,
	matches,
	memberName,
	resolveBinding,
	returnedExpression,
	variableFromScope
} from '#lib/ast.ts'
import {causeFix, causeKey, constructedFields} from '#lib/cause-fix.ts'
import {effectMethod, importedMember} from '#lib/imports.ts'
import {pipelineOf} from '#lib/pipeline.ts'

function referencesFailure(context: Context, node: ESTree.Node, parameter: ESTree.BindingIdentifier): boolean {
	if (node.type === 'UnaryExpression' && node.operator === 'void') return false
	if (node.type === 'MemberExpression' && Option.contains(memberName(node), 'message')) return false
	if (node.type === 'Identifier') {
		return Option.exists(
			variableFromScope({name: parameter.name, scope: context.sourceCode.getScope(parameter)}),
			failure => Array.some(failure.references, reference => reference.identifier === node && reference.isRead())
		)
	}
	return Array.some(childNodes(context, node), child => referencesFailure(context, child, parameter))
}

// An absent value has nothing to keep: the failure of Effect.fromOption or Effect.fromNullishOr.
function absence(context: Context, node: ESTree.Node): boolean {
	if (
		node.type === 'MemberExpression' &&
		importedMember({context, importedName: 'Effect', node}) &&
		Option.exists(memberName(node), name => name === 'fromOption' || name === 'fromNullishOr')
	) {
		return true
	}
	return Array.some(childNodes(context, node), child => absence(context, child))
}

// Whether a mapper without parameters drops a failure: the Effect it maps shows in the code, data-first or as the previous pipe step, and is no absence.
function detailedFailure(context: Context, node: ESTree.CallExpression) {
	if (node.arguments.length >= 2) {
		return Option.exists(Option.fromNullishOr(node.arguments[0]), source => !absence(context, source))
	}
	if (node.parent.type !== 'CallExpression') return false
	const call = node.parent
	return pipe(
		Array.findFirstIndex(call.arguments, argument => argument === node),
		Option.flatMap(index => {
			if (index > 0) return Option.fromNullishOr(call.arguments[Number.decrement(index)])
			if (call.callee.type === 'MemberExpression' && Option.contains(memberName(call.callee), 'pipe')) {
				return Option.some(call.callee.object)
			}
			return Option.none()
		}),
		Option.exists(source => !absence(context, source))
	)
}

// A failure nested in the new one keeps the cause too: SocketError.make({reason: SocketOpenError.make({cause})}).
function keepsCause(context: Context, fields: ESTree.ObjectExpression, parameter: ESTree.BindingIdentifier): boolean {
	return Array.some(
		fields.properties,
		property =>
			property.type === 'Property' &&
			((causeKey(property) && referencesFailure(context, property.value, parameter)) ||
				Option.exists(constructedFields(property.value), inner => keepsCause(context, inner, parameter)))
	)
}

function dropsCause(context: Context, argument: ESTree.Node, options: {readonly bare: boolean}) {
	const node = resolveBinding(context, argument)
	if (
		node.type !== 'ArrowFunctionExpression' &&
		node.type !== 'FunctionExpression' &&
		node.type !== 'FunctionDeclaration'
	) {
		return false
	}
	// Leaving a detailed failure out of the parameters drops it as surely as leaving it out of the fields.
	if (Array.isArrayEmpty(node.params)) {
		return (
			options.bare && Option.isSome(Option.flatMap(Option.fromNullishOr(returnedExpression(node)), constructedFields))
		)
	}
	const parameter = node.params[0]
	if (parameter?.type !== 'Identifier') return false
	return pipe(
		Option.fromNullishOr(returnedExpression(node)),
		Option.flatMap(constructedFields),
		Option.exists(fields => !keepsCause(context, fields, parameter))
	)
}

function report(context: Context, node: ESTree.Node) {
	context.report({
		fix: fixer => causeFix({context, fixer, node: resolveBinding(context, node)}),
		message: 'Keep the original failure as the new error’s cause: X.make({cause, message}).',
		node
	})
}

function reportOption(context: Context, key: string, options: {readonly bare: boolean}, argument: ESTree.Node) {
	if (argument.type !== 'ObjectExpression') return
	for (const property of argument.properties) {
		if (
			property.type === 'Property' &&
			property.key.type === 'Identifier' &&
			property.key.name === key &&
			dropsCause(context, property.value, options)
		) {
			report(context, property.value)
		}
	}
}

function logged(context: Context, node: ESTree.Node) {
	return containsNode({
		context,
		matches: child =>
			child.type === 'CallExpression' &&
			child.callee.type === 'MemberExpression' &&
			importedMember({context, importedName: 'Effect', node: child.callee}) &&
			Option.exists(memberName(child.callee), matches(/^log(?:Trace|Debug|Info|Warning|Error|Fatal)$/u)),
		node,
		throughFunctions: true
	})
}

function loggedRecovery(context: Context, node: ESTree.CallExpression) {
	return (
		logged(context, node) ||
		Option.exists(pipelineOf(context, node), piped =>
			Array.some(
				[piped.subject, ...piped.steps],
				step =>
					step.type === 'CallExpression' &&
					Option.exists(
						effectMethod({context, node: step}),
						method => method === 'tapError' || method === 'tapCause'
					) &&
					logged(context, step)
			)
		)
	)
}

export const recoverNamedFailures = defineRule({
	create: context => ({
		CallExpression: node => {
			const name = effectMethod({context, node})
			if (Option.exists(name, method => Array.contains(['catch', 'catchCause', 'orElseSucceed'], method))) {
				if (loggedRecovery(context, node)) return
				context.report({
					message:
						'Recover with Effect.catchTag for a named failure, use Effect.option for absence, or log the failure before recovering; do not turn every failure into an ordinary result.',
					node
				})
				return
			}
			if (
				Option.exists(name, method => method === 'catchIf' || method === 'retry') &&
				containsNode({
					context,
					matches: child =>
						child.type === 'BinaryExpression' &&
						Array.contains(['===', '!==', '==', '!='], child.operator) &&
						Array.some(
							[child.left, child.right],
							side => side.type === 'MemberExpression' && Option.contains(memberName(side), 'message')
						),
					node,
					throughFunctions: true
				})
			) {
				context.report({message: 'Choose recovery or retry by a typed reason or tag, not message wording.', node})
				return
			}
			if (Option.contains(name, 'mapError')) {
				const bare = detailedFailure(context, node)
				pipe(
					node.arguments,
					Array.filter(argument => dropsCause(context, argument, {bare})),
					Array.forEach(callback => report(context, callback))
				)
				return
			}
			if (Option.contains(name, 'mapBoth')) {
				const bare = detailedFailure(context, node)
				Array.forEach(node.arguments, argument => reportOption(context, 'onFailure', {bare}, argument))
				return
			}
			if (!Option.exists(name, method => method === 'try' || method === 'tryPromise')) return
			Option.map(Array.head(node.arguments), argument => reportOption(context, 'catch', {bare: true}, argument))
		},
		MemberExpression: node => {
			if (!importedMember({context, importedName: 'Effect', node})) return
			const method = Option.getOrElse(memberName(node), Function.constant(''))
			if (!Array.contains(['ignore', 'ignoreCause', 'orDie'], method)) return
			if (
				Array.contains(['ignore', 'ignoreCause'], method) &&
				node.parent.type === 'CallExpression' &&
				Array.some(
					node.parent.arguments,
					argument =>
						argument.type === 'ObjectExpression' &&
						Array.every(argument.properties, property => property.type === 'Property') &&
						Array.some(
							argument.properties,
							property =>
								!property.computed &&
								((property.key.type === 'Identifier' && property.key.name === 'log') ||
									(property.key.type === 'Literal' && property.key.value === 'log')) &&
								property.value.type === 'Literal' &&
								(property.value.value === true || Predicate.isString(property.value.value))
						)
				)
			) {
				return
			}
			context.report({
				message:
					'Keep the typed failure with its cause, or log best-effort work with Effect.ignore({log: "Warn", message}); do not drop it or turn it into a defect.',
				node
			})
		}
	}),
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'sample.ts': `import {Effect, Schema} from 'effect'
class ReadError extends Schema.TaggedError<ReadError, {readonly brand: unique symbol}>()('ReadError', {cause: Schema.Defect(), message: Schema.String}) {}
export const failure = Effect.mapError(Effect.fail('offline'), cause => ReadError.make({cause, message: 'The read failed.'}))`
					},
					{
						'sample.ts': `import {Effect, Option, Schema} from 'effect'
class ReadError extends Schema.TaggedError<ReadError, {readonly brand: unique symbol}>()('ReadError', {cause: Schema.OptionFromOptionalKey(Schema.Defect()), message: Schema.String}) {}
export const failure = Effect.mapError(Effect.fail('offline'), cause => ReadError.make({cause: Option.some(cause), message: 'The read failed.'}))`
					}
				],
				fixes: [
					{
						'sample.ts': `import {Effect, Option, Schema} from 'effect'
class ReadError extends Schema.TaggedError<ReadError, {readonly brand: unique symbol}>()('ReadError', {cause: Schema.OptionFromOptionalKey(Schema.Defect()), message: Schema.String}) {}
export const failure = Effect.mapError(Effect.fail('offline'), () => ReadError.make({cause: Option.none(), message: 'The read failed.'}))`
					}
				]
			}
		},
		fixable: 'code',
		type: 'problem'
	}
})
