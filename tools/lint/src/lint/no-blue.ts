import {Predicate} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'

import {BLUE_MESSAGE, blueString} from '#lib/blue.ts'

// No string names a blue, on the web, the iPhone or in an MCP view: a hex, an oklch(), hsl() or rgb() value, or a named blue such as PlatformColor's 'systemBlue'. Stylesheets and Swift are checked by `deslop-lint styles`.
export const noBlue = defineRule({
	create: context => ({
		Literal: node => {
			if (Predicate.isString(node.value) && blueString(node.value)) context.report({message: BLUE_MESSAGE, node})
		},
		TemplateElement: node => {
			if (blueString(node.value.cooked ?? node.value.raw)) context.report({message: BLUE_MESSAGE, node})
		}
	}),
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'apps/deploy/src/home/iphone.ts': `export const ink = {cpu: '#000000', memory: '#545459', scheduled: '#005f5f', tint: 'label'}
export const issue = 'Fixed in #123'`
					}
				],
				rejected: [
					{'apps/deploy/src/home/iphone.ts': "export const cpu = '#1558b6'"},
					{'apps/deploy/src/home/iphone.ts': "export const progress = 'oklch(0.57 0.2 255)'"},
					{'apps/trips/src/home/iphone.ts': "export const tint = 'systemBlue'"},
					{'apps/scope/src/home/screen.ts': "export const bar = {color: 'blue'}"}
				]
			}
		},
		type: 'problem'
	}
})
