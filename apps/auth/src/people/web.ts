import {Array, Boolean, Function, Option, String, pipe} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import type {ToolbarAction} from '@deslop/components/model'
import {Icon, Notice} from '@deslop/components/web'
import {
	RosterAvatar,
	RosterHeading,
	RosterIcon,
	RosterNote,
	RosterRow,
	RosterRows,
	RosterSheet,
	RosterText
} from '@deslop/components/web/roster'

import {Mark} from './screen.ts'
import type {AuthRow, Detail, Entry, Group} from './screen.ts'

import type {DirectoryScreen, ListedScreen} from '#identity/screen.ts'
import {SessionRow} from '#sessions/web.ts'

const SESSIONS_HEADING = 'Browser sessions'

type Child<M> = View.Children<M, never>[number]

// A person's picture, or the glyph of what they are waiting for.
function Cover<M>(h: Html.H<M>, mark: Mark, size: number) {
	return Mark.match(mark, {
		Avatar: avatar => RosterAvatar(h, {initial: avatar.initial, size, url: avatar.url}),
		Device: () => RosterAvatar(h, {initial: '', size}),
		Glyph: glyph => RosterAvatar(h, {content: Icon(h, glyph.symbol, size / 2), initial: '', size})
	})
}

// What is not a row: a notice to retry, a line that says there is nothing, or a read still arriving.
export function Line<M>(
	h: Html.H<M>,
	reload: ListedScreen['reload'],
	entry: Exclude<Entry, {kind: 'row'}>,
	after?: View.Input<M>
) {
	if (entry.kind === 'skeleton') return RosterNote(h, 'loading', 'Loading…')
	if (entry.kind === 'empty') return h.div.key(entry.text).children(RosterNote(h, 'empty', entry.text), after)
	const target = entry.retry
	if (target === undefined) return Notice(h, entry.text)
	return Notice(h, entry.text, (element, event) => reload(element, event, target))
}

// A heading over its rows, then what is not a row.
function GroupView<M>(
	h: Html.H<M>,
	group: Group,
	draw: {line: (entry: Exclude<Entry, {kind: 'row'}>) => Child<M>; row: (item: AuthRow) => Child<M>}
) {
	const heading = Boolean.match(group.title === 'Sessions', {
		onFalse: () => group.title,
		onTrue: Function.constant(SESSIONS_HEADING)
	})
	return h.section.key(group.title).children(
		String.isNonEmpty(heading) && RosterHeading(h, heading),
		RosterRows(
			h,
			'rows',
			Array.map(group.entries, entry => {
				if (entry.kind === 'row') return draw.row(entry.row)
				return draw.line(entry)
			})
		)
	)
}

// The people an admin lists, those waiting for approval answered in their rows.
export function PeopleList<M>(h: Html.H<M>, screen: DirectoryScreen) {
	return [
		...Array.map(screen.groups, group =>
			GroupView(h, group, {
				line: entry =>
					Line(
						h,
						screen.reload,
						entry,
						Boolean.match(entry.kind === 'empty' && entry.filtered === true, {
							onFalse: Function.constUndefined,
							onTrue: () =>
								h.div
									.class('design-roster-answers')
									.children(
										screen.chooseRow(
											RosterText(h, {key: 'clear', label: 'Clear filter'}),
											'click',
											Function.constant('all')
										)
									)
						})
					),
				row: item =>
					RosterRow(h, {
						actions: Array.map(Array.reverse(item.answers ?? []), answer =>
							screen.chooseRow(
								RosterIcon(h, {
									destructive: answer.destructive,
									disabled: answer.disabled,
									key: answer.id,
									label: answer.label,
									symbol: answer.symbol
								}),
								'click',
								Function.constant(answer.id)
							)
						),
						active: item.item.id === (screen.selection.id ?? screen.id),
						aside: item.item.trailing,
						key: item.item.id,
						line: item.item.problem?.reason ?? item.item.line,
						press: (element, event) => screen.selection.select(element, event, item.item.id),
						tile: Cover(
							h,
							Boolean.match(item.answers === undefined, {
								onFalse: () => Mark.cases.Glyph.make({symbol: 'clock'}),
								onTrue: () => item.mark
							}),
							28
						),
						title: item.item.title
					})
			})
		),
		...Array.map(screen.accountNotes, note => Line(h, screen.reload, note))
	]
}

// A person's headline, the answers to their request, their sessions and the notices under them.
export function PersonDetail<M>(h: Html.H<M>, screen: ListedScreen, detail: Detail, answers: readonly ToolbarAction[]) {
	return [
		...Array.fromOption(
			Option.map(Option.fromUndefinedOr(detail.person), person =>
				h.header
					.key('person')
					.class('design-roster-person')
					.children(
						Cover(h, person.mark, 56),
						h.div.children(h.h1.children(person.item.title), h.p.children(person.item.line))
					)
			)
		),
		Array.isReadonlyArrayNonEmpty(answers) &&
			h.div
				.key('answers')
				.class('design-roster-answers')
				.children(
					Array.map(answers, item =>
						screen.toolbar.choose(
							RosterText(h, {
								destructive: String.startsWith(item.id, 'deny:'),
								disabled: item.disabled,
								key: item.id,
								label: pipe(
									item.id,
									String.startsWith('deny:'),
									Boolean.match({onFalse: Function.constant('Approve'), onTrue: Function.constant('Deny')})
								)
							}),
							'click',
							Function.constant(item.id)
						)
					)
				),
		...Array.map(detail.groups, group =>
			GroupView(h, group, {
				line: entry => Line(h, screen.reload, entry),
				row: item =>
					Option.match(Option.fromUndefinedOr(item.session), {
						onNone: Function.constUndefined,
						onSome: session => SessionRow(h, screen, item, session)
					})
			})
		),
		...Array.flatMap(detail.notes, note => {
			if (note.kind === 'row') return []
			return [Line(h, screen.reload, note)]
		})
	]
}

// The question before a waiting person is turned away.
export function DenySheet<M>(h: Html.H<M>, screen: DirectoryScreen) {
	if (screen.deny?.prompt === undefined) return undefined
	return RosterSheet(h, {
		actions: [
			screen.deny.cancel(RosterText(h, {key: 'cancel', label: 'Cancel'}), 'click'),
			screen.deny.confirm(RosterText(h, {destructive: true, key: 'deny', label: 'Deny'}), 'click')
		],
		body: 'Their request for access is declined.',
		dismiss: screen.deny.cancel,
		label: screen.deny.prompt.label
	})
}
