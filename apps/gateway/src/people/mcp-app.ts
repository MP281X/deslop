import {Array, Effect, Filter, Option, Schema} from 'effect'

import {countFormat, countOf, noneYetOf} from '@deslop/components/format'
import {Button, IconButton} from '@deslop/components/web/controls'
import {Wrap} from '@deslop/components/web/detail'
import {Empty} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Avatar, Chip} from '@deslop/components/web/status'
import {Cell, Meta, Table, TableGroup, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'
import type {UserId} from '@deslop/runtime/shared/auth'
import {ACTS, QUESTIONS} from '@deslop/runtime/shared/identity'

import {personLine} from './screen.ts'
import type {PersonRow} from './screen.ts'

import {CallArgs} from '#ai-proxy/mcp-app.ts'
import {PEOPLE_GROUPS} from '#home/screen.ts'

const COLUMNS = {
	action: {end: true, label: '', width: 'max-content'},
	name: {label: 'Person', width: 'minmax(0, 1fr)'},
	seen: {end: true, label: 'Active', optional: true, width: 'max-content'}
} satisfies Record<string, ColumnOptions>

// Approving is the answer a request ends on, as on Gateway's rows; removing is the one that cannot be undone.
const VARIANTS = {approve: 'primary', deny: 'default', remove: 'danger'} as const

export const PEOPLE: AppUri = 'ui://gateway/people'

// A person's buttons' arguments: approve, deny, ask before removing, and remove.
export type PersonCalls = {
	readonly approve: string
	readonly ask: string
	readonly deny: string
	readonly remove: string
}

// A person's row and what its buttons send.
export type PersonEntry = readonly [person: PersonRow, calls: PersonCalls]

// What each of a person's buttons sends, as the JSON the page passes back.
export const personCalls = Effect.fn('McpApp.personCalls')(function* (id: UserId) {
	return yield* Effect.all(
		{
			approve: Schema.encodeEffect(CallArgs)({allow: true, id}),
			ask: Schema.encodeEffect(CallArgs)({remove: id}),
			deny: Schema.encodeEffect(CallArgs)({allow: false, id}),
			remove: Schema.encodeEffect(CallArgs)({id})
		} satisfies Record<keyof PersonCalls, unknown>,
		{concurrency: 1}
	)
})

// How many people and requests there are, and the one button that opens the directory; nothing private until it is tapped.
export function peopleSummary(h: WebHost, counts: {readonly people: number; readonly waiting: number}) {
	if (counts.people === 0) return Empty(h, {symbol: 'person.crop.circle', title: noneYetOf('people')})
	return Wrap(h).children(
		Text(h, {text: countOf(counts.people, 'person', 'people')}),
		counts.waiting > 0 && Chip(h, {label: `${countFormat.format(counts.waiting)} waiting`, tone: 'warning'}),
		Button(h, {variant: counts.waiting > 0 ? 'primary' : undefined})
			.attr('data-call', 'people_rows')
			.children(counts.waiting > 0 ? 'Review requests' : 'Manage people')
	)
}

// A person's buttons, as Gateway's rows draw them: Deny and Approve while they wait, Remove for a member, none for an admin. Removing asks once more in the row, with Cancel; the confirmation's label names the handle.
function actions(h: WebHost, person: PersonRow, calls: PersonCalls, options: {readonly asking: boolean}) {
	if (options.asking) {
		return [
			Button(h).key('cancel').attr('data-call', 'people_rows').children('Cancel'),
			Button(h, {variant: 'danger'})
				.key('confirm')
				.attrs({
					'aria-label': `${QUESTIONS.remove.confirm} ${person.handle}`,
					'data-args': calls.remove,
					'data-call': 'remove_person'
				})
				.children(QUESTIONS.remove.confirm)
		]
	}
	if (person.waiting) {
		return Array.map(['deny', 'approve'] as const, act =>
			Button(h, {variant: VARIANTS[act]})
				.key(act)
				.attrs({
					'aria-label': `${ACTS[act].label} ${person.handle}`,
					'data-args': calls[act],
					'data-call': 'admit_person'
				})
				.children(ACTS[act].label)
		)
	}
	return (
		person.role === 'Member' &&
		IconButton(h, {danger: true, label: `${ACTS.remove.label} ${person.handle}`, symbol: ACTS.remove.symbol})
			.key('remove')
			.attrs({'data-args': calls.ask, 'data-call': 'people_rows'})
	)
}

function group(h: WebHost, title: string, people: readonly PersonEntry[], asking: Option.Option<UserId>) {
	return (
		Array.isReadonlyArrayNonEmpty(people) &&
		TableGroup(h, {
			count: people.length,
			key: title,
			rows: Array.map(people, entry => {
				const person = entry[0]
				// Only a member can be removed, so a request never shows the confirmation, whatever id the call names.
				const confirming = Option.contains(asking, person.id) && person.role === 'Member'
				return TableRow(h, {key: person.id}).children(
					Cell(h, COLUMNS.name, {name: true}).children(
						Avatar(h, {initial: person.mark.initial, url: person.mark.url}),
						Text(h, {text: person.name}),
						// While Remove asks, the line under the name says what removing does, as Gateway's question does.
						Meta(h, confirming ? QUESTIONS.remove.note : personLine(person))
					),
					Cell(h, COLUMNS.seen).children(person.age),
					Cell(h, COLUMNS.action).children(actions(h, person, entry[1], {asking: confirming}))
				)
			}),
			title
		})
	)
}

// Only the app sees these rows, grouped and drawn as Gateway's People page draws them. Initials keep the view free of remote requests.
export function peopleView(
	h: WebHost,
	people: readonly PersonEntry[],
	options: {readonly asking: Option.Option<UserId>}
) {
	if (Array.isReadonlyArrayEmpty(people)) return Empty(h, {symbol: 'person.crop.circle', title: noneYetOf('people')})
	// The sign-ins waiting apart from members, in the order read.
	const [waiting, members] = Array.partition(
		people,
		Filter.fromPredicate((entry: PersonEntry) => entry[0].waiting)
	)
	return Table(h, {
		columns: [COLUMNS.name, COLUMNS.seen, COLUMNS.action],
		groups: [
			group(h, PEOPLE_GROUPS.waiting, waiting, options.asking),
			group(h, PEOPLE_GROUPS.members, members, options.asking)
		],
		key: 'people',
		label: 'People'
	})
}

// The exact list_people count in T3, with private management on demand.
export const peopleResource = layerMcpView({name: 'People', tool: 'list_people', uri: PEOPLE})
