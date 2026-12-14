import {Array, Option, Predicate, String} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {isFunction, memberName, variableFromScope} from '#lib/ast.ts'
import {importedMember} from '#lib/imports.ts'

// Every combinator that hands its callback a failure: catch*, mapError, tapError*, orElse*, and an onFailure case.
function failureHandler(node: ESTree.Node): boolean {
	if (Predicate.isNullish(node.parent)) return false
	if (node.parent.type === 'Property' && node.parent.value === node) {
		if (!node.parent.computed && node.parent.key.type === 'Identifier' && node.parent.key.name === 'onFailure') {
			return true
		}
		return node.parent.parent.type === 'ObjectExpression' && failureHandler(node.parent.parent)
	}
	return (
		node.parent.type === 'CallExpression' &&
		node.parent.callee !== node &&
		node.parent.callee.type === 'MemberExpression' &&
		Option.exists(memberName(node.parent.callee), name =>
			Option.isSome(String.match(name, /^(?:catch|mapError|tapError|orElse)/u))
		)
	)
}

function failureParameter(context: Context, node: ESTree.Node) {
	if (node.type !== 'Identifier') return false
	return Option.exists(variableFromScope({name: node.name, scope: context.sourceCode.getScope(node)}), variable =>
		Array.some(
			variable.defs,
			definition => definition.type === 'Parameter' && isFunction(definition.node) && failureHandler(definition.node)
		)
	)
}

// An Error's message, cause and stack are not enumerable, so projecting a failure drops the copy a boundary meant to send.
export const noPickedFailure = defineRule({
	create: context => {
		// Every reported projection is Struct's, written in this file.
		if (!String.includes(context.sourceCode.text, 'Struct')) return {}
		return {
			CallExpression: node => {
				if (
					node.callee.type !== 'MemberExpression' ||
					!importedMember({context, importedName: 'Struct', node: node.callee}) ||
					!Option.exists(memberName(node.callee), name => name === 'pick' || name === 'omit')
				) {
					return
				}
				if (
					node.arguments.length === 1
						? failureHandler(node)
						: Predicate.isNotUndefined(node.arguments[0]) && failureParameter(context, node.arguments[0])
				) {
					context.report({
						message:
							"Struct.pick and Struct.omit copy only own enumerable properties, so a failure's message and cause vanish; encode the failure through a Schema of the fields it keeps, such as HttpServerResponse.schemaJson.",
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
						'sample.ts': `import {Effect, Schema, Struct} from 'effect'
export class ReadError extends Schema.TaggedError<ReadError, {readonly brand: unique symbol}>()('ReadError', {message: Schema.String}) {}
export type Refusal = typeof Refusal.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- a refusal is the wire form of a ReadError, encoded from the error and never made on its own
export const Refusal = Schema.Struct(Struct.pick(ReadError.fields, ['message']))
export const refusal = Effect.catchTag(Effect.fail(ReadError.make({message: 'Offline.'})), 'ReadError', error =>
	Schema.encodeEffect(Refusal)(error)
)`
					}
				],
				rejected: [
					{
						'sample.ts': `import {Effect, Schema, Struct} from 'effect'
export class ReadError extends Schema.TaggedError<ReadError, {readonly brand: unique symbol}>()('ReadError', {message: Schema.String}) {}
export const refusal = Effect.catchTag(Effect.fail(ReadError.make({message: 'Offline.'})), 'ReadError', error =>
	Effect.succeed(Struct.pick(error, ['message']))
)`
					}
				]
			}
		},
		type: 'problem'
	}
})
