import {Array, Option, Predicate, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {ESTree} from 'vite-plus/lint/plugins'

import {appSource} from '#lib/app-file.ts'
import {memberName, propertyKey, resolveBinding} from '#lib/ast.ts'
import {isTestFile} from '#lib/test-api.ts'

// The primitives that draw a pane's empty, missing or failed state: the web's `Empty`, the iPhone's `unavailable` and its list form, and an app's own wrapper of one.
const STATE_CALLS = ['Empty', 'listMessage', 'unavailable', 'unavailableColumn', 'unavailableView']

const CHEVRON = /^chevron\.(?:backward|down|forward|left|right|up)$/u

function calleeName(node: ESTree.CallExpression) {
	if (node.callee.type === 'Identifier') return Option.some(node.callee.name)
	if (node.callee.type === 'MemberExpression') return memberName(node.callee)
	return Option.none()
}

// A symbol written out in place, or a choice between such symbols.
function spelledSymbol(node: ESTree.Node): boolean {
	if (node.type === 'ConditionalExpression') return spelledSymbol(node.consequent) || spelledSymbol(node.alternate)
	return (node.type === 'Literal' && Predicate.isString(node.value)) || node.type === 'TemplateLiteral'
}

// A pane's own state draws the symbol its section declares, or the shared one for a search, a missing item, the network or a failure; and only the shared primitives draw a chevron.
export const stateSymbol = defineRule({
	create: context => {
		if (Predicate.isUndefined(appSource(context.filename)) || isTestFile(context)) return {}
		return {
			CallExpression: node => {
				if (!Option.exists(calleeName(node), name => Array.contains(STATE_CALLS, name))) return
				pipe(
					node.arguments,
					Array.flatMap(argument => {
						const options = resolveBinding(context, argument)
						return options.type === 'ObjectExpression' ? options.properties : []
					}),
					Array.forEach(property => {
						if (
							property.type === 'Property' &&
							Option.contains(propertyKey(property), 'symbol') &&
							spelledSymbol(property.value)
						) {
							context.report({
								message:
									"Draw an empty or failed state with its section's symbol, `sectionOf(SECTIONS, id).symbol`, or a shared `STATE_SYMBOLS` entry (search, missing, offline, failed), so one state reads one way in every app.",
								node: property.value
							})
						}
					})
				)
			},
			Literal: node => {
				if (Predicate.isString(node.value) && CHEVRON.test(node.value)) {
					context.report({
						message:
							"A chevron belongs to the shared primitives: a row's disclosure (`foldRow`, `disclosure`, `turningChevron`, `RowFold`), the shell's Back, `SORT_SYMBOLS` or `PAGE_TURNS`, so it turns and points one way in every app.",
						node
					})
				}
			}
		}
	},
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'apps/stash/src/home/web.ts': `declare function Empty(h: string, options: {readonly symbol: string; readonly title: string}): string
declare function noneFor(plural: string, query: string): string
declare const STATE_SYMBOLS: {readonly search: string}
declare const SECTIONS: readonly [{readonly symbol: string}]
export const noMatch = Empty('h', {symbol: STATE_SYMBOLS.search, title: noneFor('notes', 'q')})
export const none = Empty('h', {symbol: SECTIONS[0].symbol, title: noneFor('notes', '')})
export const code = 'chevron.left.forwardslash.chevron.right'`
					}
				],
				rejected: [
					{
						'apps/stash/src/home/web.ts': `declare function Empty(h: string, options: {readonly symbol: string; readonly title: string}): string
export const noMatch = Empty('h', {symbol: 'magnifyingglass', title: 'No notes for “q”'})`
					},
					{
						'apps/trips/src/tickets/iphone.ts': `declare function unavailable<M>(ui: string, options: {readonly symbol?: string; readonly title: string}): M
declare const offline: boolean
export const ticket = unavailable<never>('ui', {symbol: offline ? 'wifi.slash' : 'ticket', title: 'Unavailable offline'})`
					},
					{'apps/deploy/src/home/screen.ts': "export const sorted = {symbol: 'chevron.up'}"}
				]
			}
		},
		type: 'problem'
	}
})
