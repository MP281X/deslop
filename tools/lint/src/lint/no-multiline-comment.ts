import {Number, Array, Option, String, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {ESTree} from 'vite-plus/lint/plugins'

import {matches} from '#lib/ast.ts'

function adjacentLines(first: ESTree.Comment, second: ESTree.Comment) {
	return (
		first.type === 'Line' && second.type === 'Line' && second.loc.start.line === Number.increment(first.loc.end.line)
	)
}

export const noMultilineComment = defineRule({
	create: context => ({
		Program: () => {
			const comments = Array.filter(
				context.sourceCode.getAllComments(),
				comment =>
					!matches(/^\s*(?:eslint|oxlint|fallow-|@effect-diagnostics|@ts-|\/\s*<reference|#region|#endregion)/u)(
						comment.value
					)
			)
			pipe(
				comments,
				Array.filter(
					(comment, index) =>
						(pipe(
							comments,
							Array.get(Number.increment(index)),
							Option.exists(next => adjacentLines(comment, next))
						) &&
							!pipe(
								comments,
								Array.get(Number.decrement(index)),
								Option.exists(previous => adjacentLines(previous, comment))
							)) ||
						(comment.type === 'Block' && String.includes(String.trim(comment.value), '\n'))
				),
				Array.forEach(comment =>
					context.report({
						message:
							'Keep one short line that states an outside constraint, or delete the comment and rename or split the code; joining the lines into one long line is not a fix.',
						node: comment
					})
				)
			)
		}
	}),
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'sample.ts': `export function remaining(limit: number, used: number) {
// The provider counts its reserved slots against the same limit.
return limit - used
}`
					}
				],
				rejected: [
					{
						'sample.ts': `/* The provider counts its reserved slots
   against the same limit. */
export function remaining(limit: number, used: number) { return limit - used }`
					}
				]
			}
		},
		type: 'suggestion'
	}
})
