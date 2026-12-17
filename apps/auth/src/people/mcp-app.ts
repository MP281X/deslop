import {Array, Effect, Option, Schema} from 'effect'

import {Figure} from '@deslop/components/format'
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

export type CallArgs = typeof CallArgs.Type
// A button's arguments, as the JSON the page passes back.
export const CallArgs = Schema.fromJsonString(Schema.Unknown)

const COLUMNS = {
	action: {end: true, label: '', width: 'max-content'},
	person: {label: PERSON_LABELS.person, width: 'minmax(0, 1fr)'},
	sessions: {label: PERSON_LABELS.sessions, optional: true, width: 'max-content'},
	since: {end: true, label: PERSON_LABELS.since, optional: true, width: 'max-content'},
	state: {label: PERSON_LABELS.state, width: 'max-content'}
} satisfies Record<string, ColumnOptions>

export const PEOPLE: AppUri = 'ui://auth/people'

// The app-only read the page draws first: the counts the model received, and the tap that opens the private rows.
export const PEOPLE_SUMMARY = 'people_summary'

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
	if (counts.people === 0) return Empty(h, {symbol: 'person.crop.circle', title: 'Nobody yet'})
	return Wrap(h).children(
		Text(h, {text: counts.people === 1 ? '1 person' : `${counts.people} people`}),
		counts.waiting > 0 && Chip(h, {label: `${counts.waiting} waiting`, tone: 'warning'}),
		Button(h, {variant: counts.waiting > 0 ? 'primary' : undefined})
			.attr('data-call', 'people_rows')
			.children(counts.waiting > 0 ? 'Review requests' : 'Manage people')
	)
}

// A person's buttons: Deny and Approve while they wait, Remove for a member, none for an admin. Removing asks once more, naming the handle.
function actions(h: WebHost, person: AuthRow, calls: PersonCalls, options: {readonly asking: boolean}) {
	if (options.asking) {
		return [
			Button(h).attr('data-call', 'people_rows').children('Keep'),
			Button(h, {variant: 'danger'})
				.attrs({'data-args': calls.remove, 'data-call': 'remove_person'})
				.children(`${QUESTIONS.remove.confirm} ${person.handle}`)
		]
	}
	// A request's answer ends on Approve, as a dialog ends on its confirmation.
	return Array.map(person.waiting ? (['deny', 'approve'] as const) : person.acts, act =>
		Button(h, {variant: act === 'remove' ? 'danger' : undefined})
			.key(act)
			.attrs({
				'aria-label': `${ACTS[act].label} ${person.handle}`,
				'data-args': calls[act === 'remove' ? 'ask' : act],
				'data-call': act === 'remove' ? 'people_rows' : 'admit_person'
			})
			.children(ACTS[act].label)
	)
}

// Only the app sees these rows: each person's face and name over the line that tells them apart, their state, their active sessions, since when, and their acts. Initials keep the view free of remote requests.
export function peopleView(
	h: WebHost,
	people: readonly (readonly [person: AuthRow, calls: PersonCalls])[],
	options: {readonly asking: Option.Option<UserId>}
) {
	if (Array.isReadonlyArrayEmpty(people)) return Empty(h, {symbol: 'person.crop.circle', title: 'Nobody yet'})
	return Table(h, {
		columns: [COLUMNS.person, COLUMNS.state, COLUMNS.sessions, COLUMNS.since, COLUMNS.action],
		key: 'people',
		label: 'People',
		rows: Array.map(people, entry => {
			const person = entry[0]
			return TableRow(h, {key: person.id}).children(
				Cell(h, COLUMNS.person, {name: true}).children(
					Avatar(h, person.mark),
					Text(h, {text: person.name}),
					Meta(h, person.line)
				),
				Cell(h, COLUMNS.state).children(Chip(h, {label: person.state.text, tone: person.state.tone})),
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
				Cell(h, COLUMNS.action).children(
					actions(h, person, entry[1], {asking: Option.contains(options.asking, person.id)})
				)
			)
		})
	})
}

// The exact list_people count in T3, with private management on demand.
export const peopleResource = layerMcpView({fragment: PEOPLE_SUMMARY, name: 'People', tool: 'list_people', uri: PEOPLE})
