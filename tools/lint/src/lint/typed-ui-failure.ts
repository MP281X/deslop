import {Array, Option, Predicate, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {resolveBinding} from '#lib/ast.ts'
import {importedMember} from '#lib/imports.ts'

function isErrorField(property: ESTree.ObjectPropertyKind) {
	if (property.type !== 'Property') return false
	return (
		(!property.computed && property.key.type === 'Identifier' && property.key.name === 'error') ||
		(property.key.type === 'Literal' && property.key.value === 'error')
	)
}

function failureSchema(context: Context, propertyName: string, options: ESTree.Node) {
	const object = resolveBinding(context, options)
	if (object.type !== 'ObjectExpression') return
	// A later spread or computed key could override the error field; only report a known value.
	const property = pipe(
		object.properties,
		Array.findLast(field => field.type === 'SpreadElement' || field.computed || isErrorField(field)),
		Option.getOrUndefined
	)
	if (property?.type !== 'Property' || !isErrorField(property)) return
	const schema = resolveBinding(context, property.value)
	if (
		schema.type !== 'MemberExpression' ||
		!importedMember({context, importedName: 'Schema', node: schema, propertyName})
	) {
		return
	}
	return property.value
}

export const typedRpcReadFailure = defineRule({
	create: context => ({
		CallExpression: node => {
			if (
				node.callee.type !== 'MemberExpression' ||
				!importedMember({
					context,
					importedName: 'AsyncResult',
					node: node.callee,
					propertyName: 'Schema',
					source: 'effect/reactivity'
				})
			) {
				return
			}

			const options = node.arguments[0]
			if (Predicate.isUndefined(options)) return
			const schema = failureSchema(context, 'Unknown', options)
			if (Predicate.isNotUndefined(schema)) {
				context.report({
					message: 'Use the typed RPC read failure schema here; preserve domain, AuthError and client failures.',
					node: schema
				})
			}
		}
	}),
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'apps/deploy/src/inventory/screen.ts': `import {Schema} from 'effect'
import {AsyncResult} from 'effect/reactivity'
class DeployError extends Schema.TaggedError<DeployError, {readonly brand: unique symbol}>()('DeployError', {message: Schema.String}) {}
export type InventoryRead = typeof InventoryRead.Type
export const InventoryRead = AsyncResult.Schema({error: DeployError, success: Schema.String})`
					}
				],
				rejected: [
					{
						'apps/deploy/src/inventory/screen.ts': `import {Schema} from 'effect'
import {AsyncResult} from 'effect/reactivity'
export const InventoryRead = AsyncResult.Schema({error: Schema.Unknown, success: Schema.String})`
					}
				]
			}
		},
		type: 'problem'
	}
})

export const typedCommandFailure = defineRule({
	create: context => ({
		CallExpression: node => {
			if (
				node.callee.type !== 'CallExpression' ||
				node.callee.callee.type !== 'MemberExpression' ||
				!importedMember({
					context,
					importedName: 'Command',
					node: node.callee.callee,
					propertyName: 'Service',
					source: 'effect/ui'
				})
			) {
				return
			}

			const options = node.arguments[1]
			if (Predicate.isUndefined(options)) return
			const schema = failureSchema(context, 'String', options)
			if (Predicate.isNotUndefined(schema)) {
				context.report({
					message: 'Keep the tagged command failure in its error schema; choose its display text in the feature.',
					node: schema
				})
			}
		}
	}),
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'apps/gateway/src/reads.ts': `import {Command} from 'effect/ui'
import {Schema} from 'effect'
class AuthError extends Schema.TaggedError<AuthError, {readonly brand: unique symbol}>()('AuthError', {message: Schema.String}) {}
export class Admit extends Command.Service<Admit>()('Gateway/Admit', {args: {}, error: AuthError}) {}`,
						'command.d.ts': `declare module 'effect/ui' {
	export const Command: {
		Service: <Self>() => (key: string, options: {args: object; error: object}) => new () => {readonly instance: (value: Self) => Self}
	}
}`
					}
				],
				rejected: [
					{
						'apps/gateway/src/reads.ts': `import {Command} from 'effect/ui'
import {Schema} from 'effect'
export class Admit extends Command.Service<Admit>()('Gateway/Admit', {args: {}, error: Schema.String}) {}`,
						'command.d.ts': `declare module 'effect/ui' {
	export const Command: {
		Service: <Self>() => (key: string, options: {args: object; error: object}) => new () => {readonly instance: (value: Self) => Self}
	}
}`
					}
				]
			}
		},
		type: 'problem'
	}
})
