import {defineRule} from 'vite-plus/lint/plugins'

import {matches} from '#lib/ast.ts'

// A directive is its whole first word: `oxlint-disablement` is prose.
const DIRECTIVE =
	/^\s*(?:(?:eslint|oxlint)-(?:disable|enable)(?:-next-line|-line)?|fallow-ignore(?:-next-line|-file)?|@effect-diagnostics(?:-next-line)?|@ts-(?:expect-error|ignore|nocheck))(?:\s|$)/u
// The one disable: the next line only, exactly one rule, and the reason after ` -- `.
const REASONED = /^ oxlint-disable-next-line [^\s,]+ -- \S/u

export const noDisableComment = defineRule({
	create: context => ({
		Program: () => {
			for (const comment of context.sourceCode.getAllComments()) {
				if (matches(DIRECTIVE)(comment.value) && !(comment.type === 'Line' && matches(REASONED)(comment.value))) {
					context.report({
						message:
							'Change the code so the check passes; for a real edge case write `// oxlint-disable-next-line <rule> -- <why>`, naming one rule and its reason.',
						node: comment
					})
				}
			}
		}
	}),
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'sample.ts': `// oxlint-disablement of the old reader is described in the README.
export function isAdmin(id: number) { return id === 1 }`
					}
				],
				rejected: [
					{
						'sample.ts': `// @ts-ignore
export function isAdmin(id: number) { return id === 1 }`
					}
				]
			}
		},
		type: 'problem'
	}
})
