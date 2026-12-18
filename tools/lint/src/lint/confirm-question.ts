import {Option, Predicate, String, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {ESTree} from 'vite-plus/lint/plugins'

import {appSource} from '#lib/app-file.ts'
import {isTestFile} from '#lib/test-api.ts'
import {writtenText} from '#lib/written.ts'

// The words of the actions that ask first.
const ASKS = /^(?:Delete|Deny|Discard|End|Remove|Sign out)\b/u

// The question before a destructive action is one sentence in every app, `confirmTitle(action, subject)`: the action's word and what it acts on, such as “Delete FR 206?”.
export const confirmQuestion = defineRule({
	create: context => {
		if (Predicate.isUndefined(appSource(context.filename)) || isTestFile(context)) return {}
		function check(node: ESTree.Node) {
			pipe(
				writtenText(node),
				Option.filter(text => ASKS.test(text) && String.endsWith(text, '?')),
				Option.map(() =>
					context.report({
						message:
							'Ask with `confirmTitle(action, subject)` from `@deslop/components/components`, such as “Delete FR 206?”, so every destructive question reads alike.',
						node
					})
				)
			)
		}
		return {Literal: check, TemplateLiteral: check}
	},
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'apps/trips/src/pass/iphone.ts': `declare function confirmTitle(action: string, subject: string): string
export const title = confirmTitle('Delete', 'FR 206')
export const question = 'Which train?'`
					}
				],
				rejected: [
					{'apps/trips/src/pass/iphone.ts': 'export const title = (name: string) => `Delete ${name}?`'},
					{'apps/gateway/src/sessions/shared.ts': "export const title = 'End session?'"}
				]
			}
		},
		type: 'problem'
	}
})
