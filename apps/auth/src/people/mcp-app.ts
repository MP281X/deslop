import {Array, Effect, Option, Schema} from 'effect'

import {Figure, countFormat, countOf, noneYetOf} from '@deslop/components/format'
import {Button} from '@deslop/components/web/controls'
import {Wrap} from '@deslop/components/web/detail'
import {Empty} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Avatar, Chip, quantity} from '@deslop/components/web/status'
import {Cell, Meta, Table, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'
import type {UserId} from '@deslop/runtime/shared/auth'
import {ACTS, QUESTIONS} from '@deslop/runtime/shared/identity'

import {PERSON_LABELS, sessionsText} from './screen.ts'
import type {AuthRow} from './screen.ts'

// Approving is the answer a request ends on, as on Gateway's rows; removing is the one that cannot be undone.
const VARIANTS = {approve: 'primary', deny: 'default', remove: 'danger'} as const

export type CallArgs = typeof CallArgs.Type
// A button's arguments, as the JSON the page passes back.
export const CallArgs = Schema.fromJsonString(Schema.Unknown)

const COLUMNS = {
	action: {end: true, label: '', width: 'max-content'},
	person: {label: PERSON_LABELS.person, width: 'minmax(0, 1fr)'},
	sessions: {label: PERSON_LABELS.sessions, optional: true, width: 'max-content'},
	since: {end: true, label: PERSON_LABELS.since, optional: true, width: 'max-content'}
} satisfies Record<string, ColumnOptions>

export const PEOPLE: AppUri = 'ui://auth/people'

// A person's buttons' arguments: approve, deny, ask before removing, and remove.
export type PersonCalls = {
	readonly approve: string
	readonly ask: string
	readonly deny: string
	readonly remove: string
}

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

// A person's buttons: Deny and Approve while they wait, Remove for a member, none for an admin. Removing asks once more in the row, with Gateway's Cancel; the confirmation's label names the handle.
function actions(h: WebHost, person: AuthRow, calls: PersonCalls, options: {readonly asking: boolean}) {
	if (options.asking) {
		return [
			Button(h).attr('data-call', 'people_rows').children('Cancel'),
			// The row already names the person, so a long handle never widens the button past the name.
			Button(h, {variant: 'danger'})
				.attrs({
					'aria-label': `${QUESTIONS.remove.confirm} ${person.handle}`,
					'data-args': calls.remove,
					'data-call': 'remove_person'
				})
				.children(QUESTIONS.remove.confirm)
		]
	}
	// A request's answer ends on Approve, as a dialog ends on its confirmation.
	return Array.map(person.waiting ? (['deny', 'approve'] as const) : person.acts, act =>
		Button(h, {variant: VARIANTS[act]})
			.key(act)
			.attrs({
				'aria-label': `${ACTS[act].label} ${person.handle}`,
				'data-args': calls[act === 'remove' ? 'ask' : act],
				'data-call': act === 'remove' ? 'people_rows' : 'admit_person'
			})
			.children(ACTS[act].label)
	)
}

// Only the app sees these rows: each person's face and name over the line that tells them apart and their state beside it, their active sessions, since when, and their acts. Initials keep the view free of remote requests.
export function peopleView(
	h: WebHost,
	people: readonly (readonly [person: AuthRow, calls: PersonCalls])[],
	options: {readonly asking: Option.Option<UserId>}
) {
	if (Array.isReadonlyArrayEmpty(people)) return Empty(h, {symbol: 'person.crop.circle', title: noneYetOf('people')})
	return Table(h, {
		columns: [COLUMNS.person, COLUMNS.sessions, COLUMNS.since, COLUMNS.action],
		key: 'people',
		label: 'People',
		rows: Array.map(people, entry => {
			const person = entry[0]
			// Only a member can be removed, so a request never shows the confirmation, whatever id the call names.
			const asking = Option.contains(options.asking, person.id) && Array.contains(person.acts, 'remove')
			// A name and its handle take up to two lines beside the buttons rather than losing their ends, and no more, so a very long name never stretches the row.
			return TableRow(h, {key: person.id, lines: 2, wrap: true}).children(
				Cell(h, COLUMNS.person, {name: true}).children(
					Avatar(h, person.mark),
					Text(h, {text: person.name}),
					// While Remove asks, the line under the name keeps the handle that tells two people of one name apart and says what removing does, as Gateway's question does.
					Meta(h, asking ? `${person.handle} · ${QUESTIONS.remove.note}` : person.line),
					Chip(h, {label: person.state.text, tone: person.state.tone})
				),
				Cell(h, COLUMNS.sessions).children(
					person.sessions.total === 0
						? Meta(h, sessionsText(person.sessions))
						: quantity(
								h,
								person.sessions.active / person.sessions.total,
								Figure.make({prefix: '', slot: 'none', unit: '', value: sessionsText(person.sessions)})
							)
				),
				Cell(h, COLUMNS.since).children(person.since),
				Cell(h, COLUMNS.action).children(actions(h, person, entry[1], {asking}))
			)
		})
	})
}

// The exact list_people count in T3, with private management on demand.
export const peopleResource = layerMcpView({name: 'People', tool: 'list_people', uri: PEOPLE})
