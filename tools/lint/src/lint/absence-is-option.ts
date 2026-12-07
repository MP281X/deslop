import {Array, Option, Predicate} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {importedMember, matches, memberName} from '#lib/ast.ts'

const TYPE_MESSAGE =
	'Type an absent value as Option.Option<A>; only a contract.ts, contracts.ts or shared.ts wire file writes `?:`, `undefined`, `null` or Absent.'

// A schema whose decoded value can be missing, and the Option schema that decodes the same wire.
const SCHEMAS: Record<string, string> = {
	NullOr: 'Schema.OptionFromNullOr',
	UndefinedOr: 'Schema.OptionFromOptionalKey',
	optional: 'Schema.OptionFromOptionalKey',
	optionalKey: 'Schema.OptionFromOptionalKey'
}

// The app layout's wire files: a feature's contract.ts and shared.ts, and an app's contracts.ts.
const isWireFile = matches(/(?:^|[/\\])(?:contracts?|shared)\.ts$/u)

function schemaName(context: Context, node: ESTree.Node) {
	if (node.type !== 'MemberExpression' || !importedMember({context, importedName: 'Schema', node})) {
		return Option.none<string>()
	}
	return Option.filter(memberName(node), name => Predicate.hasProperty(SCHEMAS, name))
}

// An optional key around a nullable schema reads both spellings of absence at once.
function replacement(context: Context, node: ESTree.CallExpression, name: string) {
	const inner = node.arguments[0]
	if (
		(name === 'optional' || name === 'optionalKey') &&
		inner?.type === 'CallExpression' &&
		Option.contains(schemaName(context, inner.callee), 'NullOr')
	) {
		return 'Schema.OptionFromOptionalNullOr'
	}
	return SCHEMAS[name] ?? 'Schema.OptionFromOptionalKey'
}

function nullableArgument(context: Context, node: ESTree.CallExpression) {
	if (node.parent.type !== 'CallExpression' || node.parent.arguments[0] !== node) return false
	const outer = schemaName(context, node.parent.callee)
	return Array.some(['optional', 'optionalKey'], name => Option.contains(outer, name))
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

export const absenceIsOption = defineRule({
	create: context => {
		const schemaCalls = {
			CallExpression: (node: ESTree.CallExpression) => {
				if (nullableArgument(context, node)) return
				Option.map(schemaName(context, node.callee), name =>
					context.report({
						message: `Decode it with ${replacement(context, node, name)}(…), so the decoded value is an Option.`,
						node: node.callee
					})
				)
			}
		}
		if (isWireFile(context.filename)) return schemaCalls
		function report(node: ESTree.Node) {
			if (!underOptional(node)) context.report({message: TYPE_MESSAGE, node})
		}
		function reportOptional(node: ESTree.Node) {
			if (optionalFlag(node)) report(node)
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
export function title(name: Option.Option<string>) { return Option.getOrElse(name, Function.constant('Untitled')) }`
					},
					{
						'contract.ts': `import {Schema} from 'effect'
export type Encoded = {readonly title?: string; readonly note: string | undefined}
export type Note = typeof Note.Type
export const Note = Schema.Struct({title: Schema.OptionFromOptionalKey(Schema.String)})`
					}
				]
			}
		},
		type: 'problem'
	}
})
