import {Array, Option, Predicate, String, Struct, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {ESTree} from 'vite-plus/lint/plugins'

import {appSource} from '#lib/app-file.ts'
import {isTestFile} from '#lib/test-api.ts'
import {writtenText} from '#lib/written.ts'

// Each state a read can stand in, worded once in `@deslop/components/format` and `verdict`: the start of a sentence an app writes instead, and the shared word it takes.
const WORDS = [
	{
		message:
			'Say `RECONNECTING` from `@deslop/components/format`: the one word, on every surface, for a read whose connection opens again.',
		start: /^(?:Reconnecting\b|Connection lost\b|Waiting for (?:a connection|\S+ to reconnect))/u
	},
	{
		message:
			'Give `PaneRead.Failed` its noun and the shell titles it, or say `couldNotLoad(noun)`: “Couldn’t load notes” reads alike on every surface.',
		start: /^Couldn[’']t load\b/u
	},
	{
		message:
			'Draw what is on its way in the shape of its rows (bones, `loadingSection`), or say `READING` for a value inside a row already drawn and `readingOf(thing)` for a thing that takes its place, such as `Reading Chapter 30…`.',
		// A line that says something is on its way, with its ellipsis or without, never a sentence about it such as `Loading the picture took too long.`
		start: /^(?:Loading|Reading|Opening|Fetching)\b[^.!?]*…?$/u
	},
	{
		message:
			'Say how current the figures are with `headLine`, or `updatedAt(clock)` for a clock of its own: `Updated 06:10` reads alike on every surface.',
		start: /^(?:Last updated\b|Updated \S)/u
	}
]

// A literal that is an object's `title`, as a pane, an empty state or a dialog takes it.
function isTitle(node: ESTree.Node) {
	return (
		Predicate.isNotNull(node.parent) &&
		node.parent.type === 'Property' &&
		node.parent.value === node &&
		!node.parent.computed &&
		node.parent.key.type === 'Identifier' &&
		node.parent.key.name === 'title'
	)
}

// A literal a tag test names, such as `PaneRead.is('Loading')` or `Predicate.isTagged(read, 'Loading')`: a case's name, not a word anyone reads.
function isTagName(node: ESTree.Node) {
	if (
		Predicate.isNull(node.parent) ||
		node.parent.type !== 'CallExpression' ||
		!Array.contains(node.parent.arguments, node)
	) {
		return false
	}
	const name =
		node.parent.callee.type === 'MemberExpression' && !node.parent.callee.computed
			? node.parent.callee.property
			: node.parent.callee
	return name.type === 'Identifier' && (name.name === 'is' || name.name === 'isTagged')
}

// A read's states read one way in every app: reconnecting, failed to load, still reading, last updated, and empty.
export const stateWords = defineRule({
	create: context => {
		if (Predicate.isUndefined(appSource(context.filename)) || isTestFile(context)) return {}
		function check(node: ESTree.Node) {
			// A module path or a property's own name is not a word anyone reads.
			if (
				Predicate.isNotNull(node.parent) &&
				(node.parent.type === 'ImportDeclaration' || (node.parent.type === 'Property' && node.parent.key === node))
			) {
				return
			}
			if (isTagName(node)) {
				return
			}
			Option.map(writtenText(node), text => {
				pipe(
					WORDS,
					Array.findFirst(word => word.start.test(text)),
					Option.map(Struct.get('message')),
					Option.orElse(() =>
						Option.liftPredicate(
							'Word an empty state with `noneOf`, `noneYetOf`, `noneFor` or `noneWithin` from `@deslop/components/format`, so “No …” reads alike on every surface.',
							() => isTitle(node) && String.startsWith(text, 'No ')
						)
					),
					Option.map(found => context.report({message: found, node}))
				)
			})
		}
		return {Literal: check, TemplateLiteral: check}
	},
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'apps/trips/src/home/screen.ts': `declare const RECONNECTING: string
declare function noneOf(plural: string): string
export const read = {cause: RECONNECTING, noun: 'trips'}
export const empty = {title: noneOf('trips')}
export const cause = 'No reservation in Trips matches it.'
export const lastRead = 'Last read 5 min ago'
export const slow = 'Loading the picture took too long.'
declare const PaneRead: {is: (tag: string) => (read: unknown) => boolean}
export const waiting = PaneRead.is('Loading')`
					}
				],
				rejected: [
					{'apps/trips/src/app.ts': "export const cause = 'Waiting for Trips to reconnect…'"},
					{'apps/scope/src/reads.ts': 'export const cause = (noun: string) => `Reconnecting to ${noun}…`'},
					{'apps/opm/src/library/screen.ts': "export const CHAPTERS_FAILED = 'Couldn’t load chapters'"},
					{'apps/gateway/src/home/screen.ts': "export const label = 'Loading activity…'"},
					{'apps/opm/src/library/screen.ts': 'export const loading = (title: string) => `Loading ${title}`'},
					{'apps/trips/src/tickets/view.ts': "export const OPENING_TICKET = 'Opening ticket…'"},
					{'apps/deploy/src/home/iphone.ts': "export const label = 'Loading'"},
					{'apps/trips/src/day/shared.ts': 'export const line = (clock: string) => `Updated ${clock}`'},
					{'apps/trips/src/home/web.ts': "export const empty = {title: 'No trips'}"}
				]
			}
		},
		type: 'problem'
	}
})
