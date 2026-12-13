import {Option, String} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'

import {matches} from '#lib/ast.ts'

// A directive is its whole first word: `oxlint-disablement` is prose.
const DIRECTIVE =
	/^\s*(?:(?:eslint|oxlint)-(?:disable|enable)(?:-next-line|-line)?|fallow-ignore(?:-next-line|-file)?|@effect-diagnostics(?:-next-line)?|@ts-(?:expect-error|ignore|nocheck))(?:\s|$)/u
// The one disable: the next line only, exactly one rule, and the reason after ` -- `.
const REASONED =
	/^ (?:@effect-diagnostics-next-line [a-zA-Z0-9]+:off|oxlint-disable-next-line [^\s,]+) -- (?<reason>\S.*)$/u
// Reject placeholders and stock excuses. Review still checks the stated invariant against the code.
const GENERIC =
	/^(?:(?:this is |an? |the )*(?:edge case|false positive|special case|known issue|workaround|intentional|temporary|test only|by design|for now|trust me|not applicable|legacy code|because reasons)|(?:todo|fixme)\b.*)[.! ]*$/iu

function justified(comment: string) {
	const reason = Option.getOrUndefined(String.match(comment, REASONED))?.groups?.['reason']
	return reason !== undefined && matches(/\p{L}.*\s+.*\p{L}/u)(reason) && !matches(GENERIC)(reason)
}

export const noDisableComment = defineRule({
	create: context => ({
		Program: () => {
			for (const comment of context.sourceCode.getAllComments()) {
				if (matches(DIRECTIVE)(comment.value) && !(comment.type === 'Line' && justified(comment.value))) {
					context.report({
						message:
							'Change the code so the check passes; for a real edge case write `// oxlint-disable-next-line <rule> -- <why>` or `\u0040effect-diagnostics-next-line <rule>:off -- <why>`, naming one rule and the specific invariant that makes the exception safe.',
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
