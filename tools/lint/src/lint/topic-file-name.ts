import {Option} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'

import {GENERIC_NAME, appFile} from '#lib/app-file.ts'
import {matches} from '#lib/ast.ts'

// app-layout names an app's files; this names a package's and a tool's.
const GENERIC_FILE = new RegExp(`[/\\\\]${GENERIC_NAME}`, 'u')

export const topicFileName = defineRule({
	create: context => ({
		Program: node => {
			if (Option.isNone(appFile(context.filename)) && matches(GENERIC_FILE)(context.filename)) {
				context.report({message: 'Name this file for its topic, as in format.ts or keyed-lock.ts.', node})
			}
		}
	}),
	meta: {
		docs: {
			examples: {
				accepted: [{'keyed-lock.ts': 'export function remaining(limit: number, used: number) { return limit - used }'}],
				rejected: [
					{'src/lib/utils.ts': 'export function remaining(limit: number, used: number) { return limit - used }'}
				]
			}
		},
		type: 'problem'
	}
})
