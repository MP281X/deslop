import {Option, Predicate, String, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {ESTree} from 'vite-plus/lint/plugins'

import {appSource} from '#lib/app-file.ts'
import {isTestFile} from '#lib/test-api.ts'
import {writtenText} from '#lib/written.ts'

// The words of what is done at once, and of the one act that still asks.
const ACTS = /^(?:Delete|Deny|Discard|End|Revoke|Sign out)\b/u
const ASKS = /^Remove\b/u

function messageFor(text: string) {
	if (!String.endsWith(text, '?')) return undefined
	if (ACTS.test(text)) {
		return 'Do this at once, and offer Undo with `offeredUndo` from `@deslop/components/undo` where it can be taken back: only removing a person asks first.'
	}
	return ASKS.test(text)
		? 'Ask with `removeTitle(name)` from `@deslop/components/components`, such as “Remove ada?”, so the question reads alike everywhere.'
		: undefined
}

// Nothing asks before it acts, since Undo takes it back, except removing a person, which cannot be undone: `removeTitle(name)` asks that one everywhere.
export const confirmQuestion = defineRule({
	create: context => {
		if (Predicate.isUndefined(appSource(context.filename)) || isTestFile(context)) return {}
		function check(node: ESTree.Node) {
			const message = pipe(writtenText(node), Option.flatMapNullishOr(messageFor), Option.getOrUndefined)
			if (Predicate.isNotUndefined(message)) context.report({message, node})
		}
		return {Literal: check, TemplateLiteral: check}
	},
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'apps/gateway/src/people/screen.ts': `declare function removeTitle(name: string): string
export const title = removeTitle('ada')
export const question = 'Which train?'`
					}
				],
				rejected: [
					{'apps/trips/src/pass/iphone.ts': 'export const title = (name: string) => `Delete ${name}?`'},
					{'apps/gateway/src/ai-proxy/screen.ts': 'export const title = (name: string) => `Revoke ${name} key?`'},
					{'apps/gateway/src/sessions/shared.ts': "export const title = 'End session?'"},
					{'apps/gateway/src/people/web.ts': 'export const title = (name: string) => `Remove ${name}?`'}
				]
			}
		},
		type: 'problem'
	}
})
