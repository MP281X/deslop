import {Array, Function, Option, Predicate, String, pipe} from 'effect'

import type {Context, ESTree, Fix, Fixer} from 'vite-plus/lint/plugins'

import {childNodes, memberName, returnedExpression, rootName, variableOf} from '#lib/ast.ts'
import {effectImport, importedMember} from '#lib/imports.ts'

export function constructedFields(node: ESTree.Node) {
	if (node.type !== 'CallExpression' && node.type !== 'NewExpression') return Option.none()
	const constructs =
		node.type === 'NewExpression' ||
		(node.callee.type === 'MemberExpression' && Option.contains(memberName(node.callee), 'make'))
	const fields = node.arguments[0]
	if (!constructs || fields?.type !== 'ObjectExpression') return Option.none()
	return Option.some(fields)
}

export function causeKey(property: ESTree.ObjectPropertyKind) {
	return (
		property.type === 'Property' &&
		((property.key.type === 'Identifier' && property.key.name === 'cause') ||
			(property.key.type === 'Literal' && property.key.value === 'cause'))
	)
}

function keyName(property: ESTree.ObjectPropertyKind) {
	if (property.type !== 'Property') return Option.none()
	if (property.key.type === 'Identifier') return Option.some(property.key.name)
	if (property.key.type === 'Literal' && Predicate.isString(property.key.value)) return Option.some(property.key.value)
	return Option.none()
}

function causeField(parameter: Option.Option<ESTree.ParamPattern>, options: {readonly optional: boolean}) {
	const name = pipe(
		parameter,
		Option.flatMap(found => rootName(found)),
		Option.getOrElse(Function.constant('cause'))
	)
	if (options.optional) return `cause: Option.some(${name})`
	if (name !== 'cause') return `cause: ${name}`
	return 'cause'
}

// The binding `new X(…)` or a static `X.method(…)` calls on: the error class when the call builds one, as `X.make(…)` does.
function calledBinding(node: ESTree.Node) {
	if (node.type === 'NewExpression' && node.callee.type === 'Identifier') return Option.some(node.callee)
	if (
		node.type === 'CallExpression' &&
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

// `Schema.OptionFromOptionalKey(Schema.Defect())`, or the `Schema.OptionFromOptional` absence-is-option writes for `Schema.optional`, takes a failure that may be absent.
function optionalCause(context: Context, node: ESTree.Node) {
	return (
		node.type === 'CallExpression' &&
		Array.some(['OptionFromOptional', 'OptionFromOptionalKey'], propertyName =>
			importedMember({context, importedName: 'Schema', node: node.callee, propertyName})
		) &&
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
function declaresCause(context: Context, schema: CauseSchema, node: ESTree.Node) {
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

// Adds the mapped failure as the new error’s cause, when the error declares one in this file.
export function causeFix(input: {context: Context; fixer: Fixer; node: ESTree.Node}) {
	if (input.node.type !== 'ArrowFunctionExpression' || input.node.async) return []
	const node = input.node
	const parameter = node.params[0]
	const returned = Option.fromNullishOr(returnedExpression(node))
	if (
		(Predicate.isNotNullish(parameter) && parameter.type !== 'Identifier') ||
		!Option.exists(returned, expression =>
			declaresCause(
				input.context,
				(context, schema) => defectSchema(context, schema) || optionalCause(context, schema),
				expression
			)
		)
	) {
		return []
	}
	return pipe(
		Option.flatMap(returned, constructedFields),
		Option.flatMap(fields => {
			if (Array.some(fields.properties, property => property.type === 'SpreadElement')) return Option.none()
			const optional = Option.exists(returned, expression => declaresCause(input.context, optionalCause, expression))
			// An optional cause is written `Option.some(failure)`, with Option imported from 'effect'.
			const imports = optional
				? effectImport({context: input.context, fixer: input.fixer, name: 'Option', node})
				: Option.some(Array.empty<Fix>())
			return Option.flatMap(
				Option.all({
					imports,
					insertion: causeEdit({
						...input,
						field: causeField(Option.fromUndefinedOr(parameter), {optional}),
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
