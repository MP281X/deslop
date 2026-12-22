import {Array, Equal, Function, Option, Struct, pipe} from 'effect'

import {SIGN_OUT} from '@deslop/components/components'
import {figureText, noneWithin} from '@deslop/components/format'
import {rowList, rowsOf} from '@deslop/components/native/rows'
import type {SidebarItemOptions} from '@deslop/components/native/sidebar'
import type {ColumnLayout} from '@deslop/components/native/split'
import {loadingView} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {PaneRead} from '@deslop/components/panes'
import {APP_TINTS} from '@deslop/components/tokens'
import {ACTS} from '@deslop/runtime/shared/identity'

import {EVERYONE, PEOPLE_GROUPS, paneNotice} from './screen.ts'
import type {Person} from './screen.ts'

import type {ListedScreen} from '#identity/screen.ts'
import {actionLabel, answerId} from '#people/screen.ts'
import type {PersonRow} from '#people/screen.ts'
import {spend} from '#usage/iphone.ts'

// Everyone, then each person with access, under the thumb. A member sees only their own page, so has none.
export function sidebarItems(screen: ListedScreen): readonly SidebarItemOptions[] {
	if (screen.kind !== 'directory') return []
	const waiting = Array.countBy(screen.requests, person => Option.isNone(person.answered))
	return [
		{
			count: waiting > 0 ? waiting : undefined,
			id: EVERYONE,
			// The count is read out after it.
			label: waiting > 0 ? `${EVERYONE}, waiting for access` : EVERYONE,
			mark: {kind: 'symbol', symbol: 'person.2.fill'},
			title: EVERYONE
		},
		...Array.map(screen.people, person => ({
			id: person.id,
			mark: {kind: 'person', text: person.initial} as const,
			title: person.name
		}))
	]
}

// A sign-in waiting for an answer, Deny and Allow side by side in its row, sent at once; once answered it says so in place, until the directory reflects it.
const requestRow = rowsOf((person: PersonRow, look: {readonly held: boolean; readonly pending: boolean}) => ({
	acts: Option.isSome(person.answered)
		? []
		: Array.map(['deny', 'approve'] as const, act => ({
				disabled: look.held,
				id: answerId(act, person.id),
				label: actionLabel(act),
				leads: act === 'approve',
				place: 'button',
				spoken: `${actionLabel(act)} ${person.name}`,
				symbol: ACTS[act].symbol
			})),
	id: person.id,
	label: `${person.name}, ${person.line}`,
	line: person.waited,
	// Whoever answers sees the whole name.
	lines: 2,
	mark: {kind: 'person', text: person.mark.initial},
	markSize: 34,
	pending: look.pending,
	still: true,
	title: person.name
}))

function requests(screen: ListedScreen) {
	const held = screen.kind !== 'directory' || Option.isNone(screen.ask) || Option.isSome(screen.answering)
	return {
		id: 'requests',
		rows: Array.map(screen.requests, person =>
			requestRow(person, {held, pending: Option.contains(screen.answering, person.id)})
		),
		title: PEOPLE_GROUPS.waiting
	}
}

const seatRow = rowsOf((seat: Person['seats'][number]) => ({
	acts: Array.map(Option.toArray(seat.session), session => ({
		destructive: true,
		disabled: !session.ready,
		id: `sign-out:${session.id}`,
		label: SIGN_OUT.label,
		place: 'swipe',
		symbol: SIGN_OUT.symbol
	})),
	id: seat.id,
	label: seat.label,
	mark: {kind: 'symbol', symbol: seat.symbol},
	still: true,
	title: seat.title,
	value: seat.value
}))

function seats(person: Person, options: {readonly named: boolean}) {
	return {
		id: `seats:${person.id}`,
		rows: Array.map(person.seats, seat => seatRow(seat, undefined)),
		title: options.named ? person.name : undefined
	}
}

function lead(screen: ListedScreen) {
	const notice = paneNotice(screen)
	const answered = Option.flatMap(screen.linked, Struct.get('answered'))
	return {
		line: Option.getOrElse(notice, () =>
			Option.exists(screen.usage, Struct.get('empty'))
				? `${screen.spender} · ${noneWithin('AI calls', screen.range)}`
				: screen.spender
		),
		// What became of a request is news, not a fault.
		lineTone: Option.isSome(notice) && !Equal.equals(notice, answered) ? ('warning' as const) : undefined,
		title: Option.match(screen.usage, {onNone: Function.constant('—'), onSome: usage => figureText(usage.total.spend)})
	}
}

// The request a link opened on stands out among the others.
function linkedRow(screen: ListedScreen) {
	return Option.getOrUndefined(Option.map(screen.linked, Struct.get('id')))
}

// The spend, then who wants access or, on one person's page, what they are signed in on. Open wide, both stand beside it instead.
export function main(screen: ListedScreen, theme: Theme) {
	if (PaneRead.is('Loading')(screen.home.read)) return loadingView<never>(system, {grouped: true})
	const own = screen.kind === 'directory' ? screen.person : Array.head(screen.people)
	return rowList<never>({
		accent: APP_TINTS.gateway[theme.scheme],
		choose: screen.rowChoice,
		key: 'spend',
		lead: lead(screen),
		open: screen.pick,
		place: Option.getOrElse(screen.picked.person, Function.constant(EVERYONE)),
		refresh: screen.retry,
		sections: [
			// Another person who spent nothing has neither a flow nor keys to show here.
			...(Array.isReadonlyArrayEmpty(screen.flow.targets) ? [] : [{content: spend(screen, theme), id: 'spend'}]),
			...Option.match(own, {
				onNone: () => [{...requests(screen), shown: 'narrow' as const}],
				onSome: person => [{...seats(person, {named: false}), shown: 'narrow' as const}]
			})
		],
		selected: linkedRow(screen),
		theme
	})
}

// Beside the spend on the open Duo in landscape: who wants access, then everyone and what they are signed in on, or the one person opened.
export function beside(screen: ListedScreen, theme: Theme, _layout: ColumnLayout) {
	return rowList<never>({
		accent: APP_TINTS.gateway[theme.scheme],
		choose: screen.rowChoice,
		key: 'people',
		open: screen.pick,
		sections: [
			requests(screen),
			...pipe(
				screen.person,
				Option.match({onNone: () => screen.people, onSome: Array.of}),
				Array.map(person => seats(person, {named: true}))
			)
		],
		selected: linkedRow(screen),
		theme
	})
}
