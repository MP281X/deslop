import {Array, Option, Struct, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {containsNode, memberName, optionKeys} from '#lib/ast.ts'
import {effectMethod, importedMember} from '#lib/imports.ts'
import {pipelineOf} from '#lib/pipeline.ts'
import {isTestFile} from '#lib/test-api.ts'

function names(input: {context: Context; importedName: string; names: readonly string[]; node: ESTree.Node}) {
	return containsNode({
		context: input.context,
		matches: child =>
			child.type === 'MemberExpression' &&
			importedMember({context: input.context, importedName: input.importedName, node: child}) &&
			Option.exists(memberName(child), name => Array.contains(input.names, name)),
		node: input.node,
		throughFunctions: true
	})
}

// A bare schedule repeats for good; one in options stops at its `while`, `until` or `times`.
function repeats(context: Context, node: ESTree.Node) {
	if (node.type !== 'CallExpression') return false
	if (!Option.exists(effectMethod({context, node}), name => Array.contains(['repeat', 'schedule'], name))) return false
	return Option.exists(
		Array.last(node.arguments),
		schedule =>
			!Array.some(optionKeys(schedule), key => Array.contains(['times', 'until', 'while'], key)) &&
			names({context, importedName: 'Schedule', names: ['cron', 'fixed', 'spaced', 'windowed'], node: schedule})
	)
}

// A tick, a repeat on a fixed schedule, or a loop that waits.
function isTimer(context: Context, node: ESTree.Node) {
	return (
		names({context, importedName: 'Stream', names: ['tick'], node}) ||
		containsNode({context, matches: child => repeats(context, child), node, throughFunctions: true}) ||
		(names({context, importedName: 'Effect', names: ['forever'], node}) &&
			names({context, importedName: 'Effect', names: ['delay', 'sleep', 'timeoutOption', 'timeoutOrElse'], node}))
	)
}

// Only a server forks work for its whole life, so a timer in a page or a phone's screen is none of these.
export const everySoOften = defineRule({
	create(context) {
		if (isTestFile(context)) return {}
		return {
			MemberExpression(node) {
				if (!importedMember({context, importedName: 'Effect', node})) return
				if (!Option.exists(memberName(node), name => Array.contains(['forkDetach', 'forkIn', 'forkScoped'], name))) {
					return
				}
				// The step is the fork itself, or a call of it with its scope or options.
				const forked = pipe(
					pipelineOf(context, node),
					Option.orElse(() => pipelineOf(context, node.parent)),
					Option.map(Struct.get('node')),
					Option.getOrElse(() => node.parent)
				)
				if (!isTimer(context, forked)) return
				context.report({
					message:
						'Run it through everySoOften of @deslop/runtime/server/rounds, which records a round only when it changed something, failed or was slow.',
					node: forked
				})
			}
		}
	},
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'sample.ts': `import {Effect} from 'effect'
declare const check: Effect.Effect<void>
export const later = check.pipe(Effect.delay('1 minute'), Effect.forkScoped)`
					}
				],
				rejected: [
					{
						'sample.ts': `import {Effect, Schedule} from 'effect'
declare const check: Effect.Effect<void>
export const checks = check.pipe(Effect.repeat(Schedule.spaced('1 minute')), Effect.forkScoped)`
					}
				]
			}
		}
	}
})
