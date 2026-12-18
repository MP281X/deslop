import {Array, Option, Predicate} from 'effect'

import {inZone} from '@deslop/components/format'
import {Icon} from '@deslop/components/web'
import {Button} from '@deslop/components/web/controls'
import type {ButtonVariant} from '@deslop/components/web/controls'
import {Facts} from '@deslop/components/web/detail'
import {Empty} from '@deslop/components/web/feedback'
import type {DialogOptions} from '@deslop/components/web/feedback'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Avatar} from '@deslop/components/web/status'
import {
	Cell,
	Meta,
	RowFold,
	RowFoldGap,
	RowMore,
	RowTarget,
	Table,
	TableGroup,
	TableRow,
	Text
} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'
import {ACTS} from '@deslop/runtime/shared/identity'
import type {PersonAct} from '@deslop/runtime/shared/identity'

import {answerId} from './screen.ts'
import type {PersonRow} from './screen.ts'

import {Fold, NO_PEOPLE, PEOPLE_GROUPS, SECTION_SYMBOLS, foldId} from '#home/screen.ts'
import type {DirectoryScreen, ListedScreen} from '#identity/screen.ts'

const VARIANTS = {approve: 'primary', deny: 'danger', remove: 'danger'} as const satisfies Record<
	PersonAct,
	ButtonVariant
>

// A person's name and line, then the one answer their row asks for: Deny and Approve for a request.
export const PERSON_COLUMNS = {
	action: {end: true, label: 'Answer', width: 'max-content'},
	name: {label: 'Person', width: 'minmax(0, 1fr)'}
} satisfies Record<string, ColumnOptions>

// An act on a person from their row: Approve and Deny answer a request at once, Remove asks first.
function personAction(h: WebHost, screen: ListedScreen, person: PersonRow, act: PersonAct) {
	const disabled = screen.kind !== 'directory' || Option.isNone(screen.ask) || Option.isSome(screen.answering)
	const label = `${ACTS[act].label} ${person.handle}`
	return screen
		.choose(
			Button(h, {disabled, variant: VARIANTS[act]}).key(act).attrs({'aria-label': label, title: label}),
			'click',
			() => Option.some(answerId(act, person.id))
		)
		.children(act === 'remove' && Icon(h, ACTS.remove.symbol, 14), ACTS[act].label)
}

// A request waiting for an answer, Deny and Approve in its row; once answered it says so in place, its buttons gone, until the page is left. An MCP view passes no screen and reads it only.
export function waitingRow(h: WebHost, person: PersonRow, options: {readonly screen?: ListedScreen} = {}) {
	return TableRow(h, {
		busy: Predicate.isNotUndefined(options.screen) && Option.contains(options.screen.answering, person.id),
		key: person.id,
		lines: 2
	}).children(
		Cell(h, PERSON_COLUMNS.name, {name: true}).children(
			Avatar(h, {initial: person.mark.initial, url: person.mark.url}),
			Text(h, {text: person.name}),
			Meta(h, person.line)
		),
		Cell(h, PERSON_COLUMNS.action).children(
			Predicate.isNotUndefined(options.screen) &&
				Option.isNone(person.answered) && [
					personAction(h, options.screen, person, 'deny'),
					personAction(h, options.screen, person, 'approve')
				]
		)
	)
}

// A member or admin, opening in place what People knows of them: their account, where they signed in and when they were last active, and Remove for a member.
function memberRows(h: WebHost, person: PersonRow, options: {readonly screen?: ListedScreen} = {}) {
	const screen = options.screen
	const fold = Fold.cases.Person.make({id: person.id})
	const open = Predicate.isNotUndefined(screen) && Option.exists(screen.fold, found => foldId(found) === foldId(fold))
	const verb = open ? 'Hide' : 'Show'
	return [
		TableRow(h, {
			busy: Predicate.isNotUndefined(screen) && Option.contains(screen.answering, person.id),
			key: person.id,
			lines: 2
		}).children(
			Cell(h, PERSON_COLUMNS.name, {name: true}).children(
				Predicate.isUndefined(screen)
					? RowFoldGap(h)
					: screen.toggle(RowFold(h, {expanded: open, label: `${verb} ${person.name}`}), 'click', fold),
				Avatar(h, {initial: person.mark.initial, url: person.mark.url}),
				Predicate.isUndefined(screen)
					? Text(h, {text: person.name})
					: RowTarget(
							h,
							{href: screen.foldHref(fold), open: link => screen.toggle(link, ROW_OPEN, fold)},
							{label: `${person.name}, ${person.line}`}
						).children(person.name),
				Meta(h, person.line)
			),
			Cell(h, PERSON_COLUMNS.action)
		),
		open &&
			Predicate.isNotUndefined(screen) &&
			RowMore(h, `${person.id}:more`).children(
				Facts(h, 'facts', [
					{label: 'Account', value: person.handle},
					{label: 'Sign-in', value: person.source},
					...Option.toArray(
						Option.map(person.lastActive, at => ({
							label: 'Last active',
							value: `${inZone(at, 'day')} · ${inZone(at, 'minute')}`
						}))
					)
				]),
				person.role === 'Member' && Option.isNone(person.answered) && personAction(h, screen, person, 'remove')
			)
	]
}

// The sign-ins waiting, then everyone else with access, each group counted. On the page a request is answered from its row and a member opens in place; an MCP view passes the groups alone and reads them.
export function peopleTable(
	h: WebHost,
	people: {readonly members: readonly PersonRow[]; readonly waiting: readonly PersonRow[]},
	options: {readonly screen?: ListedScreen} = {}
) {
	if (Array.isReadonlyArrayEmpty(people.waiting) && Array.isReadonlyArrayEmpty(people.members)) {
		return Empty(h, {symbol: SECTION_SYMBOLS.people, title: NO_PEOPLE})
	}
	return Table(h, {
		columns: [PERSON_COLUMNS.name, PERSON_COLUMNS.action],
		groups: [
			Array.isReadonlyArrayNonEmpty(people.waiting) &&
				TableGroup(h, {
					count: people.waiting.length,
					key: PEOPLE_GROUPS.waiting,
					rows: Array.map(people.waiting, person => waitingRow(h, person, options)),
					title: PEOPLE_GROUPS.waiting
				}),
			Array.isReadonlyArrayNonEmpty(people.members) &&
				TableGroup(h, {
					count: people.members.length,
					key: PEOPLE_GROUPS.members,
					rows: Array.flatMap(people.members, person => memberRows(h, person, options)),
					title: PEOPLE_GROUPS.members
				})
		],
		headless: true,
		key: 'people',
		label: 'People'
	})
}

// The question before a member is removed, naming their handle and what removing does.
export function askDialog(h: WebHost, screen: DirectoryScreen) {
	return Option.flatMap(screen.ask, ask =>
		Option.map(
			ask.prompt,
			prompt =>
				({
					actions: [
						ask.cancel(Button(h), 'click').children('Cancel'),
						ask
							.confirm(Button(h, {variant: 'danger'}), 'click', {act: prompt.act, id: prompt.id})
							.children(prompt.confirm)
					],
					dismiss: ask.cancel,
					label: prompt.label,
					open: true,
					pending: false,
					text: prompt.note
				}) satisfies DialogOptions<never>
		)
	)
}
