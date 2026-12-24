import {Array, Option, Predicate, String, Struct, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {ESTree} from 'vite-plus/lint/plugins'

import {appSource} from '#lib/app-file.ts'
import {isTestFile} from '#lib/test-api.ts'
import {writtenText} from '#lib/written.ts'

// The callees whose string arguments name a case or a literal type, never words anyone reads: `PaneRead.is('Loading')`, `Predicate.isTagged(read, 'Loading')`, `Match.tag('Loading')`, `Schema.Literal('Loading')`, `Schema.Literals(['Loading'])`.
const CASE_CALLEES = [
	'is',
	'isTagged',
	'tag',
	'tags',
	'Literal',
	'Literals',
	'TaggedStruct',
	'TaggedClass',
	'TaggedError'
]

// Each state a read can stand in, worded once in `@deslop/components/format` and `verdict`: the start of a sentence an app writes instead, and the shared word it takes.
const WORDS = [
	{
		message:
			'Take why a read is not there from `paneRead` or `paneNotice` in `@deslop/runtime/client/pane`: only they know a dropped connection from a failure that will not heal.',
		start: /^(?:Reconnecting\b|Connection lost\b|Waiting for (?:a connection|\S+ to reconnect))|\bwhile reconnecting\b/u
	},
	{
		message:
			'Give `PaneRead.Failed` its noun and the shell titles it, or say `couldNotLoad(noun)`: “Couldn’t load notes” reads alike on every surface.',
		start: /^Couldn[’']t load\b/u
	},
	{
		message:
			'Draw what is on its way in the shape of its rows (bones, or `partView` on iPhone), or say `READING` for a value inside a row already drawn and `readingOf(thing)` for a thing that takes its place, such as `Reading Chapter 30…`.',
		// A line that says something is on its way: `Loading` or `Fetching` and up to three words of what, with its ellipsis or without, as `Loading Chapter 30`; `Reading` or `Opening` only with its ellipsis, as `Opening ticket…`, since `Reading list` and `Opening hours` are names. Never a sentence about it, such as `Loading the picture took too long.` or `Fetching chapters failed`.
		start:
			/^(?:(?:Loading|Fetching)(?: (?!(?:failed|took|is|was|has|could)\b)\S+){0,3}…?|(?:Reading|Opening)(?: \S+){0,3}…)$/u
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

// A literal that names a case rather than saying something: a case test's or a literal schema's argument, directly or in its array, a `_tag`, a `case`, a comparison or a type.
function isCaseName(node: ESTree.Node): boolean {
	if (Predicate.isNull(node.parent)) return false
	if (node.parent.type === 'ArrayExpression') return isCaseName(node.parent)
	if (
		node.parent.type === 'SwitchCase' ||
		node.parent.type === 'BinaryExpression' ||
		node.parent.type === 'TSLiteralType'
	) {
		return true
	}
	if (node.parent.type === 'Property') return node.parent.key.type === 'Identifier' && node.parent.key.name === '_tag'
	if (node.parent.type !== 'CallExpression' || !Array.contains(node.parent.arguments, node)) return false
	const callee =
		node.parent.callee.type === 'MemberExpression' && !node.parent.callee.computed
			? node.parent.callee.property
			: node.parent.callee
	return callee.type === 'Identifier' && Array.contains(CASE_CALLEES, callee.name)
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
			if (isCaseName(node)) {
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
						'apps/trips/src/home/screen.ts': `declare function noneOf(plural: string): string
export const empty = {title: noneOf('trips')}
export const cause = 'No reservation in Trips matches it.'
export const lastRead = 'Last read 5 min ago'
export const slow = 'Loading the picture took too long.'
export const failed = 'Fetching chapters failed'
export const shelf = 'Reading list'
export const hours = 'Opening hours'
declare const PaneRead: {is: (tag: string) => (read: unknown) => boolean}
declare const Match: {tag: (tag: string) => unknown}
declare const Schema: {Literal: (tag: string) => unknown; Literals: (tags: readonly string[]) => unknown}
export const waiting = PaneRead.is('Loading')
export const matched = Match.tag('Loading')
export const one = Schema.Literal('Loading')
export const states = Schema.Literals(['Loading', 'Ready'])
export function isLoading(tag: string) {
	return tag === 'Loading'
}`
					}
				],
				rejected: [
					{'apps/trips/src/app.ts': "export const cause = 'Waiting for Trips to reconnect…'"},
					{'apps/trips/src/flights/screen.ts': "export const saved = 'Showing saved trips while reconnecting.'"},
					{'apps/scope/src/reads.ts': 'export const cause = (noun: string) => `Reconnecting to ${noun}…`'},
					{'apps/opm/src/library/screen.ts': "export const CHAPTERS_FAILED = 'Couldn’t load chapters'"},
					{'apps/gateway/src/home/screen.ts': "export const label = 'Loading activity…'"},
					{'apps/opm/src/library/screen.ts': 'export const loading = (title: string) => `Loading ${title}`'},
					{'apps/trips/src/tickets/view.ts': "export const OPENING_TICKET = 'Opening ticket…'"},
					{'apps/deploy/src/home/iphone.ts': "export const label = 'Loading'"},
					{'apps/stash/src/home/web.ts': "export const size = 'Loading 2.5 MB…'"},
					{'apps/opm/src/reader/web.ts': "export const page = 'Reading page…'"},
					{'apps/trips/src/day/shared.ts': 'export const line = (clock: string) => `Updated ${clock}`'},
					{'apps/trips/src/home/web.ts': "export const empty = {title: 'No trips'}"}
				]
			}
		},
		type: 'problem'
	}
})
