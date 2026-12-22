import {Function, Option, Predicate} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {ESTree} from 'vite-plus/lint/plugins'

import {appSource} from '#lib/app-file.ts'
import {isTestFile} from '#lib/test-api.ts'
import {writtenText} from '#lib/written.ts'

// The words of what is done at once.
const ACTS = /^(?:Delete|Deny|Discard|End|Remove|Revoke|Sign out)\b.*\?$/su

// Nothing asks before it acts, since Undo takes it back.
export const confirmQuestion = defineRule({
	create: context => {
		if (Predicate.isUndefined(appSource(context.filename)) || isTestFile(context)) return {}
		function check(node: ESTree.Node) {
			const text = Option.getOrElse(writtenText(node), Function.constant(''))
			if (!ACTS.test(text)) return
			context.report({
				message:
					'Do this at once, and offer Undo with `offeredUndo` from `@deslop/components/undo` where it can be taken back.',
				node
			})
		}
		return {Literal: check, TemplateLiteral: check}
	},
	meta: {
		docs: {
			examples: {
				accepted: [{'apps/trips/src/pass/iphone.ts': "export const question = 'Which train?'"}],
				rejected: [
					{'apps/trips/src/pass/iphone.ts': 'export const title = (name: string) => `Delete ${name}?`'},
					{'apps/gateway/src/ai-proxy/screen.ts': 'export const title = (name: string) => `Revoke ${name} key?`'},
					{'apps/gateway/src/sessions/shared.ts': "export const title = 'End session?'"},
					{'apps/gateway/src/revokes/web.ts': 'export const title = (name: string) => `Remove ${name}?`'}
				]
			}
		},
		type: 'problem'
	}
})
