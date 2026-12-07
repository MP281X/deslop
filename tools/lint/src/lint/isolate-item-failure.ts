import {Array, Option, String, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {isFunction, memberName, returnedExpression} from '#lib/ast.ts'
import {importedMember} from '#lib/imports.ts'
import {isTestFile} from '#lib/test-api.ts'

const MESSAGE =
	"One item's failure here fails every other item: use Effect.partition, which returns the failures beside the successes, or end the callback in a recovery such as Effect.catch, Effect.result or Effect.ignore."

// The combinators that turn an item's failure into a value, so its siblings still run, and those that cannot fail.
const RECOVERY = /^(?:catch\w*|either|exit|ignore\w*|match\w*|option|orElse\w*|result|succeed|sync)$/u

function recovers(context: Context, node: ESTree.Node): boolean {
	if (node.type !== 'CallExpression') return false
	if (node.callee.type === 'MemberExpression' && importedMember({context, importedName: 'Effect', node: node.callee})) {
		return Option.exists(memberName(node.callee), name => Option.isSome(String.match(name, RECOVERY)))
	}
	// A recovery applied as the last step of a pipeline: `pipe(effect, …, Effect.catch(…))` or `effect.pipe(…)`.
	const piped =
		(node.callee.type === 'Identifier' && node.callee.name === 'pipe') ||
		(node.callee.type === 'MemberExpression' && Option.contains(memberName(node.callee), 'pipe'))
	if (piped) return Option.exists(Array.last(node.arguments), step => recovers(context, step))
	// A curried step such as Effect.catch(handler) in a pipeline.
	return node.callee.type === 'CallExpression' && recovers(context, node.callee)
}

function callbackRecovers(context: Context, callback: ESTree.Node) {
	if (callback.type !== 'ArrowFunctionExpression' && callback.type !== 'FunctionExpression') return false
	return Option.exists(Option.fromNullishOr(returnedExpression(callback)), returned => recovers(context, returned))
}

export const isolateItemFailure = defineRule({
	create: context => {
		if (isTestFile(context)) return {}
		return {
			CallExpression: node => {
				const forEach = importedMember({context, importedName: 'Effect', node: node.callee, propertyName: 'forEach'})
				const mapEffect = importedMember({
					context,
					importedName: 'Stream',
					node: node.callee,
					propertyName: 'mapEffect'
				})
				if (!forEach && !mapEffect) return
				// Data-first takes the collection first; data-last, as a pipeline step, takes the callback first.
				if (
					pipe(
						node.arguments,
						Array.findFirst(isFunction),
						Option.exists(callback => !callbackRecovers(context, callback))
					)
				) {
					context.report({message: MESSAGE, node})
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
