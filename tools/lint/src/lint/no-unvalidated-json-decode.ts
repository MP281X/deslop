import {Array, Option, Predicate, String, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {memberName, resolveBinding} from '#lib/ast.ts'
import {importedMember, isImportBinding} from '#lib/imports.ts'
import {laterSteps} from '#lib/pipeline.ts'

function unknownSchema(context: Context, node: ESTree.Node) {
	const schema = resolveBinding(context, node)
	return (
		schema.type === 'MemberExpression' &&
		importedMember({context, importedName: 'Schema', node: schema, propertyName: 'Unknown'})
	)
}

function unknownJsonSchema(context: Context, node: ESTree.Node) {
	const schema = resolveBinding(context, node)
	return (
		schema.type === 'CallExpression' &&
		schema.callee.type !== 'Super' &&
		importedMember({context, importedName: 'Schema', node: schema.callee, propertyName: 'fromJsonString'}) &&
		Predicate.isNotUndefined(schema.arguments[0]) &&
		unknownSchema(context, schema.arguments[0])
	)
}

function schemaDecoder(context: Context, callee: ESTree.Node) {
	return (
		callee.type === 'MemberExpression' &&
		importedMember({context, importedName: 'Schema', node: callee}) &&
		Option.exists(memberName(callee), String.startsWith('decode'))
	)
}

function protocolDecoder(context: Context, node: ESTree.Node) {
	const decoder = resolveBinding(context, node)
	return (
		decoder.type === 'CallExpression' &&
		schemaDecoder(context, resolveBinding(context, decoder.callee)) &&
		Predicate.isNotUndefined(decoder.arguments[0]) &&
		!unknownSchema(context, decoder.arguments[0]) &&
		!unknownJsonSchema(context, decoder.arguments[0])
	)
}

function composedValidation(context: Context, next: ESTree.Node) {
	if (protocolDecoder(context, next)) return true
	return (
		next.type === 'CallExpression' &&
		next.callee.type !== 'Super' &&
		importedMember({context, importedName: 'Effect', node: next.callee, propertyName: 'flatMap'}) &&
		Predicate.isNotUndefined(next.arguments[0]) &&
		protocolDecoder(context, next.arguments[0])
	)
}

// Preserve an immediately composed validation step, not arbitrary later uses of an unvalidated value.
function validatesResult(context: Context, node: ESTree.CallExpression) {
	const applied = pipe(
		Option.fromNullishOr(node.parent),
		Option.filter(parent => parent.type === 'CallExpression' && parent.callee === node),
		Option.getOrElse(() => node)
	)
	const next = Option.getOrUndefined(Array.head(laterSteps(context, applied)))
	if (Predicate.isNotUndefined(next)) return composedValidation(context, next)
	if (applied.parent?.type !== 'CallExpression') return false
	if (applied.parent.callee.type === 'CallExpression' && applied.parent.arguments[0] === applied) {
		return protocolDecoder(context, applied.parent.callee)
	}
	if (applied.parent.callee.type === 'Super' || applied.parent.arguments[0] !== applied) return false
	return (
		importedMember({context, importedName: 'Effect', node: applied.parent.callee, propertyName: 'flatMap'}) &&
		Predicate.isNotUndefined(applied.parent.arguments[1]) &&
		protocolDecoder(context, applied.parent.arguments[1])
	)
}

function httpDecoder(context: Context, callee: ESTree.Node) {
	if (
		callee.type !== 'MemberExpression' ||
		callee.object.type !== 'Identifier' ||
		!Option.contains(memberName(callee), 'schemaBodyJson')
	) {
		return false
	}
	const object = callee.object
	return Array.some(['HttpClientResponse', 'HttpIncomingMessage', 'HttpServerRequest'], importedName =>
		isImportBinding({context, importedName, node: object, source: 'effect/http'})
	)
}

export const noUnvalidatedJsonDecode = defineRule({
	create: context => {
		// Every reported schema is Schema.Unknown, written in this file.
		if (!String.includes(context.sourceCode.text, 'Unknown')) return {}
		return {
			CallExpression: node => {
				const schema = node.arguments[0]
				if (Predicate.isUndefined(schema) || node.callee.type === 'Super') return
				const callee = resolveBinding(context, node.callee)
				if (
					!(
						(schemaDecoder(context, callee) && unknownJsonSchema(context, schema)) ||
						(httpDecoder(context, callee) && unknownSchema(context, schema))
					) ||
					validatesResult(context, node)
				) {
					return
				}
				context.report({message: 'Replace Schema.Unknown with the protocol Schema at this JSON boundary.', node})
			}
		}
	},
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'sample.ts': `import {Schema} from 'effect'
export type Settings = typeof Settings.Type
export const Settings = Schema.fromJsonString(Schema.Struct({port: Schema.Int}))
export function readSettings(input: unknown) { return Schema.decodeUnknownEffect(Settings)(input) }`
					}
				],
				rejected: [
					{
						'sample.ts': `import {Schema} from 'effect'
export function readSettings(input: string) { return Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))(input) }`
					}
				]
			}
		},
		type: 'problem'
	}
})
