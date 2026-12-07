import {Array, Option, Predicate, String} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {appFile} from '#lib/app-file.ts'
import {matches, memberName, resolveBinding} from '#lib/ast.ts'
import {importedMember} from '#lib/imports.ts'

const GROUP_OPERATIONS = [
	'add',
	'annotate',
	'annotateMerge',
	'annotateRpcs',
	'annotateRpcsMerge',
	'merge',
	'middleware',
	'omit',
	'prefix'
]

function makesRpc(context: Context, call: ESTree.CallExpression, importedName: string) {
	return (
		call.callee.type === 'MemberExpression' &&
		importedMember({context, importedName, node: call.callee, propertyName: 'make', source: 'effect/rpc'})
	)
}

function rpcGroup(context: Context, call: ESTree.Node): boolean {
	if (call.type !== 'CallExpression' || call.callee.type !== 'MemberExpression') return false
	if (makesRpc(context, call, 'RpcGroup')) return true
	return (
		Option.exists(memberName(call.callee), name => Array.contains(GROUP_OPERATIONS, name)) &&
		rpcGroup(context, call.callee.object)
	)
}

export const featureRpc = defineRule({
	create: context => {
		const file = Option.getOrUndefined(appFile(context.filename, Array.filter(context.options, Predicate.isString)))
		if (file === undefined || !String.startsWith(file, 'src/')) return {}
		const contract = matches(/^src\/[^/]+\/contract\.ts$/u)(file)
		function report(node: ESTree.Class) {
			if (
				node.superClass === null ||
				Array.isArrayNonEmpty(node.body.body) ||
				!rpcGroup(context, resolveBinding(context, node.superClass))
			) {
				return
			}
			context.report({
				message: 'Assign RpcGroup.make(...) to a const, retaining its middleware. This subclass adds no behavior.',
				node
			})
		}
		return {
			CallExpression: node => {
				if (contract || (!makesRpc(context, node, 'Rpc') && !makesRpc(context, node, 'RpcGroup'))) return
				context.report({
					message:
						'Define RPCs and their groups in the owning feature’s contract.ts. Compose feature groups at the app root.',
					node
				})
			},
			ClassDeclaration: report,
			ClassExpression: report
		}
	},
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'apps/scope/src/telemetry/contract.ts': `import {Rpc, RpcGroup} from 'effect/rpc'
export const TelemetryRpcs = RpcGroup.make(Rpc.make('telemetry.watch'))`
					}
				],
				rejected: [
					{
						'apps/scope/src/telemetry/contract.ts': `import {Rpc, RpcGroup, RpcMiddleware} from 'effect/rpc'
class RpcAuth extends RpcMiddleware.Service<RpcAuth>()('RpcAuth') {}
export class TelemetryRpcs extends RpcGroup.make(Rpc.make('telemetry.watch')).middleware(RpcAuth) {}`
					}
				]
			}
		},
		schema: {items: {type: 'string'}, type: 'array', uniqueItems: true},
		type: 'problem'
	}
})
