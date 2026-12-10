import {Array, Option, Predicate, Schema, String, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {memberName} from '#lib/ast.ts'
import {importedMember} from '#lib/imports.ts'

const TYPE_MESSAGE =
	'Type an absent value as Option.Option<A>. `?:` marks only a key a caller may omit from a parameter’s options object (inline, or a type named …Options); `?:`, `undefined` and `null` describe JSON only in a type named …Encoded, the encoded side of a schema.'
const FLAG_MESSAGE =
	'Make the flag a required boolean; `?:` marks only a key a caller may omit from a parameter’s options object (inline, or a type named …Options).'

// Each schema whose decoded value can be missing, and the Option schema with the same encoded side.
const SCHEMAS = {
	NullOr: 'OptionFromNullOr',
	NullishOr: 'OptionFromNullishOr',
	UndefinedOr: 'OptionFromUndefinedOr',
	optional: 'OptionFromOptional',
	optionalKey: 'OptionFromOptionalKey'
} as const satisfies Record<AbsentSchema, string>

// An optional key around a nullable schema, keyed `outer(inner)`, and the one Option schema with the same encoded side.
const NESTED: Record<string, string> = {
	'optional(NullOr)': 'OptionFromOptionalNullOr',
	'optional(NullishOr)': 'OptionFromOptionalNullOr',
	'optional(UndefinedOr)': 'OptionFromOptional',
	'optionalKey(NullishOr)': 'OptionFromOptionalNullOr',
	'optionalKey(UndefinedOr)': 'OptionFromOptional'
}

// The schemas whose decoded value can be missing.
type AbsentSchema = typeof AbsentSchema.Type
const AbsentSchema = Schema.Literals(['NullOr', 'NullishOr', 'UndefinedOr', 'optional', 'optionalKey'])

function schemaName(context: Context, node: ESTree.Node) {
	if (node.type !== 'MemberExpression' || !importedMember({context, importedName: 'Schema', node})) {
		return Option.none<AbsentSchema>()
	}
	return Option.filter(memberName(node), Schema.is(AbsentSchema))
}

function innerSchema(context: Context, node: ESTree.CallExpression) {
	const inner = node.arguments[0]
	if (inner?.type !== 'CallExpression') return Option.none()
	return Option.map(schemaName(context, inner.callee), name => ({call: inner, name}))
}

// A nullable schema directly inside another absent schema is decoded by the outer one.
function nestedArgument(context: Context, node: ESTree.CallExpression) {
	return (
		node.parent.type === 'CallExpression' &&
		node.parent.arguments[0] === node &&
		Option.isSome(schemaName(context, node.parent.callee))
	)
}

function reportSchema(context: Context, node: ESTree.CallExpression, name: AbsentSchema) {
	if (node.callee.type !== 'MemberExpression') return
	const callee = node.callee
	// One schema decodes the key and its nullable value together; an unpaired nesting is decoded inside the key.
	if (
		Option.isSome(
			Option.map(innerSchema(context, node), inner =>
				Option.match(Option.fromUndefinedOr(NESTED[`${name}(${inner.name})`]), {
					onNone: () =>
						context.report({
							message: `Decode it with Schema.${SCHEMAS[inner.name]}(…) inside the key, so the decoded value is an Option.`,
							node: callee
						}),
					onSome: target =>
						context.report({
							fix: fixer =>
								fixer.replaceText(
									node,
									`${context.sourceCode.getText(callee.object)}.${target}(${pipe(
										inner.call.arguments,
										Array.map(argument => context.sourceCode.getText(argument)),
										Array.join(', ')
									)})`
								),
							message: `Decode it with Schema.${target}(…), so the decoded value is an Option.`,
							node: callee
						})
				})
			)
		)
	) {
		return
	}
	const target = SCHEMAS[name]
	context.report({
		fix: fixer => fixer.replaceText(callee, `${context.sourceCode.getText(callee.object)}.${target}`),
		message: `Decode it with Schema.${target}(…), so the decoded value is an Option.`,
		node: callee
	})
}

function optionalFlag(node: ESTree.Node) {
	return Predicate.hasProperty(node, 'optional') && node.optional === true
}

// `name?: string | undefined` reports once, at its `?:`.
function underOptional(node: ESTree.Node): boolean {
	if (node.parent === null) return false
	if (node.parent.type === 'TSUnionType' || node.parent.type === 'TSTypeAnnotation') return underOptional(node.parent)
	return optionalFlag(node.parent)
}

// A shape another program defines: a `declare` statement, module or global block describes it, not this code.
function ambient(node: ESTree.Node): boolean {
	if (Predicate.hasProperty(node, 'declare') && node.declare) return true
	return node.parent !== null && ambient(node.parent)
}

const isOptionsName = String.endsWith('Options')

// Inside a type or interface named …Encoded: the encoded side of a schema, whose keys and nulls are the JSON shape.
function encodedSide(node: ESTree.Node): boolean {
	if (
		(node.type === 'TSTypeAliasDeclaration' || node.type === 'TSInterfaceDeclaration') &&
		String.endsWith(node.id.name, 'Encoded')
	) {
		return true
	}
	return node.parent !== null && encodedSide(node.parent)
}

// A parameter, plain or defaulted, of any function or function type.
function isParameter(node: ESTree.Node): boolean {
	if (node.parent === null) return false
	if (node.parent.type === 'AssignmentPattern') return isParameter(node.parent)
	return (
		Predicate.hasProperty(node.parent, 'params') &&
		Array.isArray(node.parent.params) &&
		Array.contains(node.parent.params, node)
	)
}

// The object type of a parameter, inline or named …Options, whose keys a caller may leave out.
function optionsObject(node: ESTree.Node): boolean {
	if (node.parent === null) return false
	if (node.parent.type === 'TSIntersectionType') return optionsObject(node.parent)
	if (node.parent.type === 'TSTypeAliasDeclaration') return isOptionsName(node.parent.id.name)
	return node.parent.type === 'TSTypeAnnotation' && isParameter(node.parent.parent)
}

function flag(node: ESTree.Node) {
	return (
		Predicate.hasProperty(node, 'typeAnnotation') &&
		Predicate.hasProperty(node.typeAnnotation, 'typeAnnotation') &&
		Predicate.hasProperty(node.typeAnnotation.typeAnnotation, 'type') &&
		node.typeAnnotation.typeAnnotation.type === 'TSBooleanKeyword'
	)
}

export const absenceIsOption = defineRule({
	create: context => {
		const schemaCalls = {
			CallExpression: (node: ESTree.CallExpression) => {
				if (nestedArgument(context, node)) return
				Option.map(schemaName(context, node.callee), name => reportSchema(context, node, name))
			}
		}
		if (String.endsWith(context.filename, '.d.ts')) return schemaCalls
		function report(node: ESTree.Node) {
			if (!underOptional(node) && !ambient(node) && !encodedSide(node)) context.report({message: TYPE_MESSAGE, node})
		}
		function reportOptional(node: ESTree.Node) {
			if (!optionalFlag(node) || ambient(node) || encodedSide(node)) return
			if (node.type === 'TSPropertySignature' && optionsObject(node.parent)) return
			if (flag(node)) {
				context.report({message: FLAG_MESSAGE, node})
				return
			}
			context.report({message: TYPE_MESSAGE, node})
		}
		return {
			...schemaCalls,
			Identifier: reportOptional,
			PropertyDefinition: reportOptional,
			TSMappedType: node => {
				if (node.optional === true || node.optional === '+') report(node)
			},
			TSMethodSignature: reportOptional,
			TSNamedTupleMember: reportOptional,
			TSNullKeyword: report,
			TSOptionalType: report,
			TSPropertySignature: reportOptional,
			TSQualifiedName: node => {
				if (
					node.left.type === 'Identifier' &&
					node.left.name === 'Schema' &&
					Array.contains(['Null', 'Undefined'], node.right.name)
				) {
					report(node)
				}
			},
			TSTypeReference: node => {
				if (node.typeName.type === 'Identifier' && node.typeName.name === 'Absent') report(node)
			},
			TSUndefinedKeyword: report
		}
	},
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'sample.ts': `import {Function, Option} from 'effect'
export type ChipOptions = {readonly tint?: string}
export function title(name: Option.Option<string>) { return Option.getOrElse(name, Function.constant('Untitled')) }
export function chip(label: string, options: ChipOptions) { return [label, options.tint ?? 'gray'] }
export function badge(label: string, options: {readonly tint?: string}) { return [label, options.tint ?? 'gray'] }`
					},
					{
						'sample.ts': `import type {Option} from 'effect'
import {Schema} from 'effect'
type TreeEncoded = {readonly children?: readonly TreeEncoded[]; readonly note: string | null}
export type Tree = {readonly children: Option.Option<readonly Tree[]>; readonly note: Option.Option<string>}
export const Tree = Schema.Struct({
	children: Schema.OptionFromOptionalKey(Schema.Array(Schema.suspend((): Schema.Codec<Tree, TreeEncoded> => Tree))),
	note: Schema.OptionFromNullOr(Schema.String)
})`
					}
				],
				fixes: [
					{
						'sample.ts': `import {Schema} from 'effect'
export type Note = typeof Note.Type
export const Note = Schema.Struct({body: Schema.optional(Schema.NullOr(Schema.String)), title: Schema.optionalKey(Schema.String)})`
					}
				]
			}
		},
		fixable: 'code',
		type: 'problem'
	}
})
