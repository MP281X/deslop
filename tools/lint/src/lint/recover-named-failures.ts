import {Array, Function, Option, Predicate, String, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree, Fix, Fixer} from 'vite-plus/lint/plugins'

import {
	childNodes,
	containsNode,
	matches,
	memberName,
	resolveBinding,
	returnedExpression,
	rootName,
	variableFromScope,
	variableOf
} from '#lib/ast.ts'
import {effectImport, effectMethod, importedMember} from '#lib/imports.ts'
import {pipelineOf} from '#lib/pipeline.ts'

function constructedFields(node?: ESTree.Expression | null) {
	if (node?.type !== 'CallExpression' && node?.type !== 'NewExpression') return Option.none()
	const constructs =
		node.type === 'NewExpression' ||
		(node.callee.type === 'MemberExpression' && Option.contains(memberName(node.callee), 'make'))
	const fields = node.arguments[0]
	if (!constructs || fields?.type !== 'ObjectExpression') return Option.none()
	return Option.some(fields)
}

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

function causeKey(property: ESTree.ObjectPropertyKind) {
	return (
		property.type === 'Property' &&
		((property.key.type === 'Identifier' && property.key.name === 'cause') ||
			(property.key.type === 'Literal' && property.key.value === 'cause'))
	)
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
			if (index > 0) return Option.fromNullishOr(call.arguments[index - 1])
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
	if (Array.isArrayEmpty(node.params)) return options.bare && Option.isSome(constructedFields(returnedExpression(node)))
	const parameter = node.params[0]
	if (parameter?.type !== 'Identifier') return false
	return Option.exists(constructedFields(returnedExpression(node)), fields => !keepsCause(context, fields, parameter))
}

function keyName(property: ESTree.ObjectPropertyKind) {
	if (property.type !== 'Property') return Option.none()
	if (property.key.type === 'Identifier') return Option.some(property.key.name)
	if (property.key.type === 'Literal' && Predicate.isString(property.key.value)) return Option.some(property.key.value)
	return Option.none()
}

function causeField(parameter: Option.Option<ESTree.ParamPattern>, optional: boolean) {
	const name = pipe(
		parameter,
		Option.flatMap(found => rootName(found)),
		Option.getOrElse(Function.constant('cause'))
	)
	if (optional) return `cause: Option.some(${name})`
	if (name !== 'cause') return `cause: ${name}`
	return 'cause'
}

// The binding `new X(…)` or a static `X.method(…)` calls on: the error class when the call builds one, as `X.make(…)` does.
function calledBinding(node?: ESTree.Node | null) {
	if (node?.type === 'NewExpression' && node.callee.type === 'Identifier') return Option.some(node.callee)
	if (
		node?.type === 'CallExpression' &&
		node.callee.type === 'MemberExpression' &&
		node.callee.object.type === 'Identifier'
	) {
		return Option.some(node.callee.object)
	}
	return Option.none()
}

// `cause: Schema.Defect()` takes any failure; a narrower field may reject the one being mapped.
function defectSchema(context: Context, node: ESTree.Node) {
	if (node.type === 'MemberExpression') {
		return (
			importedMember({context, importedName: 'Schema', node}) &&
			Option.exists(memberName(node), name => name === 'Defect' || name === 'Unknown')
		)
	}
	return (
		node.type === 'CallExpression' &&
		importedMember({context, importedName: 'Schema', node: node.callee, propertyName: 'Defect'})
	)
}

// `Schema.OptionFromOptionalKey(Schema.Defect())` takes a failure that may be absent.
function optionalCause(context: Context, node: ESTree.Node) {
	return (
		node.type === 'CallExpression' &&
		importedMember({context, importedName: 'Schema', node: node.callee, propertyName: 'OptionFromOptionalKey'}) &&
		Array.some(node.arguments, argument => argument.type !== 'SpreadElement' && defectSchema(context, argument))
	)
}

type CauseSchema = (context: Context, node: ESTree.Node) => boolean

function hasCauseField(context: Context, node: ESTree.Node, schema: CauseSchema): boolean {
	if (
		node.type === 'ObjectExpression' &&
		Array.some(
			node.properties,
			property => causeKey(property) && property.type === 'Property' && schema(context, property.value)
		)
	) {
		return true
	}
	return Array.some(childNodes(context, node), child => hasCauseField(context, child, schema))
}

// The error is declared in this file with a `cause: Schema.Defect()` field; an imported one, or one with another field, is left to a person.
function declaresCause(context: Context, schema: CauseSchema, node?: ESTree.Node | null) {
	return Option.exists(calledBinding(node), name =>
		Option.exists(variableOf(context, name), variable =>
			Array.some(
				variable.defs,
				definition =>
					(definition.node.type === 'ClassDeclaration' &&
						Predicate.isNotNullish(definition.node.superClass) &&
						hasCauseField(context, definition.node.superClass, schema)) ||
					(definition.node.type === 'VariableDeclarator' &&
						Predicate.isNotNullish(definition.node.init) &&
						hasCauseField(context, definition.node.init, schema))
			)
		)
	)
}

// A missing cause is added; an optional one the call leaves as `Option.none()` takes the failure instead.
function causeEdit(input: {
	context: Context
	field: string
	fields: ESTree.ObjectExpression
	fixer: Fixer
	optional: boolean
}) {
	return pipe(
		input.fields.properties,
		Array.findFirst(causeKey),
		Option.match({
			onNone: () =>
				Option.some(
					pipe(
						input.fields.properties,
						Array.findFirst(property => Option.exists(keyName(property), key => String.Order(key, 'cause') > 0)),
						Option.match({
							onNone: () =>
								Option.match(Array.last(input.fields.properties), {
									onNone: () => input.fixer.replaceText(input.fields, `{${input.field}}`),
									onSome: last => input.fixer.insertTextAfter(last, `, ${input.field}`)
								}),
							onSome: property => input.fixer.insertTextBefore(property, `${input.field}, `)
						})
					)
				),
			onSome: property => {
				if (
					!input.optional ||
					property.type !== 'Property' ||
					property.value.type !== 'CallExpression' ||
					!Array.isArrayEmpty(property.value.arguments) ||
					!importedMember({
						context: input.context,
						importedName: 'Option',
						node: property.value.callee,
						propertyName: 'none'
					})
				) {
					return Option.none()
				}
				return Option.some(input.fixer.replaceText(property, input.field))
			}
		})
	)
}

function fix(input: {context: Context; fixer: Fixer; node: ESTree.Node}) {
	if (input.node.type !== 'ArrowFunctionExpression' || input.node.async) return []
	const node = input.node
	const parameter = node.params[0]
	if (
		(Predicate.isNotNullish(parameter) && parameter.type !== 'Identifier') ||
		!declaresCause(
			input.context,
			(context, schema) => defectSchema(context, schema) || optionalCause(context, schema),
			returnedExpression(node)
		)
	) {
		return []
	}
	return pipe(
		constructedFields(returnedExpression(node)),
		Option.flatMap(fields => {
			if (Array.some(fields.properties, property => property.type === 'SpreadElement')) return Option.none()
			const optional = declaresCause(input.context, optionalCause, returnedExpression(node))
			// An optional cause is written `Option.some(failure)`, with Option imported from 'effect'.
			const imports = optional
				? effectImport({context: input.context, fixer: input.fixer, name: 'Option', node})
				: Option.some(Array.empty<Fix>())
			return Option.flatMap(
				Option.all({
					imports,
					insertion: causeEdit({
						...input,
						field: causeField(Option.fromUndefinedOr(parameter), optional),
						fields,
						optional
					})
				}),
				edits => {
					if (Predicate.isNotNullish(parameter)) return Option.some([...edits.imports, edits.insertion])
					const open = input.context.sourceCode.getFirstToken(node)
					const close = input.context.sourceCode.getTokenBefore(node.body, {filter: token => token.value === ')'})
					// A new `cause` parameter would hide an outer `cause` the body reads.
					if (
						open?.value !== '(' ||
						close === null ||
						Array.some(
							input.context.sourceCode.getScope(node.body).through,
							reference => reference.identifier.name === 'cause'
						)
					) {
						return Option.none()
					}
					return Option.some([
						...edits.imports,
						input.fixer.replaceTextRange([open.range[0], close.range[1]], '(cause)'),
						edits.insertion
					])
				}
			)
		}),
		Option.getOrElse(() => [])
	)
}

function report(context: Context, node: ESTree.Node) {
	context.report({
		fix: fixer => fix({context, fixer, node: resolveBinding(context, node)}),
		message: 'Keep the original failure as the new error’s cause: X.make({cause, message}).',
		node
	})
}

function reportOption(context: Context, key: string, options: {readonly bare: boolean}, argument?: ESTree.Node) {
	if (argument?.type !== 'ObjectExpression') return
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

function messageTest(context: Context, node: ESTree.Node) {
	return containsNode({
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
			if (Option.exists(name, method => method === 'catchIf' || method === 'retry') && messageTest(context, node)) {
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
			reportOption(context, 'catch', {bare: true}, node.arguments[0])
		},
		MemberExpression: node => {
			if (!importedMember({context, importedName: 'Effect', node})) return
			const method = Option.getOrElse(memberName(node), Function.constant(''))
			if (!Array.contains(['ignore', 'ignoreCause', 'orDie', 'orDieWith'], method)) return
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
class ReadError extends Schema.TaggedError<ReadError>()('ReadError', {cause: Schema.Defect(), message: Schema.String}) {}
export const failure = Effect.mapError(Effect.fail('offline'), cause => ReadError.make({cause, message: 'The read failed.'}))`
					},
					{
						'sample.ts': `import {Effect, Option, Schema} from 'effect'
class ReadError extends Schema.TaggedError<ReadError>()('ReadError', {cause: Schema.OptionFromOptionalKey(Schema.Defect()), message: Schema.String}) {}
export const failure = Effect.mapError(Effect.fail('offline'), cause => ReadError.make({cause: Option.some(cause), message: 'The read failed.'}))`
					}
				],
				fixes: [
					{
						'sample.ts': `import {Effect, Option, Schema} from 'effect'
class ReadError extends Schema.TaggedError<ReadError>()('ReadError', {cause: Schema.OptionFromOptionalKey(Schema.Defect()), message: Schema.String}) {}
export const failure = Effect.mapError(Effect.fail('offline'), () => ReadError.make({cause: Option.none(), message: 'The read failed.'}))`
					}
				]
			}
		},
		fixable: 'code',
		type: 'problem'
	}
})
