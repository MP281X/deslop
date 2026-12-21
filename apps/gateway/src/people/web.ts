import {Array, Option, Predicate} from 'effect'

import {inZone} from '@deslop/components/format'
import type {SymbolName} from '@deslop/components/model'
import {sectionOf} from '@deslop/components/sections'
import {Icon} from '@deslop/components/web'
import type {LogoName} from '@deslop/components/web'
import {Button, IconButton} from '@deslop/components/web/controls'
import type {ButtonVariant} from '@deslop/components/web/controls'
import {Facts} from '@deslop/components/web/detail'
import {Empty} from '@deslop/components/web/feedback'
import type {DialogOptions} from '@deslop/components/web/feedback'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Avatar} from '@deslop/components/web/status'
import {Cell, Meta, RowFold, RowMore, RowTarget, Table, TableGroup, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'
import {ACTS} from '@deslop/runtime/shared/identity'
import type {PersonAct} from '@deslop/runtime/shared/identity'

import {actionLabel, answerId, standingOf} from './screen.ts'
import type {PersonRow, SignIn} from './screen.ts'

import {Fold, NO_PEOPLE, PEOPLE_GROUPS, SECTIONS, foldId} from '#home/screen.ts'
import type {DirectoryScreen, ListedScreen} from '#identity/screen.ts'

const VARIANTS = {approve: 'primary', deny: 'default', remove: 'danger'} as const satisfies Record<
	PersonAct,
	ButtonVariant
>

// Where a request signed in from, as a mark in the line's ink: GitHub's logo, or the globe for any other sign-in.
const SIGN_IN_MARKS = {GitHub: 'github', Tailnet: 'globe'} as const satisfies Record<SignIn, SymbolName | LogoName>

// A person's name and line, then the one answer their row asks for: Allow and Deny for a request.
const PERSON_COLUMNS = {
	action: {end: true, label: 'Answer', width: 'minmax(min-content, min(36%, 132px))'},
	name: {label: 'Person', width: 'minmax(0, 1fr)'}
} satisfies Record<string, ColumnOptions>

// An act on a person from their row: Deny and Allow answer a request at once as their symbols alone, side by side, Remove asks first with its word.
function personAction(h: WebHost, screen: ListedScreen, person: PersonRow, act: PersonAct) {
	const disabled = screen.kind !== 'directory' || Option.isNone(screen.ask) || Option.isSome(screen.answering)
	const label = `${actionLabel(act)} ${person.handle}`
	if (act !== 'remove') {
		return screen.choose(IconButton(h, {disabled, label, symbol: ACTS[act].symbol}).key(act), 'click', () =>
			Option.some(answerId(act, person.id))
		)
	}
	return screen
		.choose(
			Button(h, {disabled, variant: VARIANTS[act]}).key(act).attrs({'aria-label': label, title: label}),
			'click',
			() => Option.some(answerId(act, person.id))
		)
		.children(Icon(h, ACTS[act].symbol, 14), actionLabel(act))
}

// The line under a name: a request's sign-in mark and how long it has waited, such as `1 h`, on one line however narrow; a member's where they signed in and when they were last active.
function personLine(h: WebHost, person: PersonRow) {
	if (person.role !== 'Waiting') return Meta(h, person.line)
	return Meta(h, '')
		.attrs({'aria-label': person.line, role: 'img', title: person.line})
		.children(Icon(h, SIGN_IN_MARKS[person.source], 12), ` ${person.brief}`)
}

// A person's row, opening in place what People knows of them: their account, where they signed in and when they were last active. A request answers from its row with Allow and Deny, and once answered says so in place until the directory reflects it; a member's Remove waits in the opened part and asks first. An MCP view passes no screen and reads it only.
export function personRows(h: WebHost, person: PersonRow, options: {readonly screen?: ListedScreen} = {}) {
	const screen = options.screen
	const fold = Fold.cases.Person.make({id: person.id})
	const open = Predicate.isNotUndefined(screen) && Option.exists(screen.fold, found => foldId(found) === foldId(fold))
	const waiting = person.role === 'Waiting'
	const verb = open ? 'Hide' : 'Show'
	return [
		TableRow(h, {
			busy: Predicate.isNotUndefined(screen) && Option.contains(screen.answering, person.id),
			key: person.id,
			// A request's name wraps whole, so two long handles never read alike; the line under it keeps one line.
			lines: 1,
			wrap: waiting
		}).children(
			Cell(h, PERSON_COLUMNS.name, {name: true}).children(
				Predicate.isUndefined(screen) || waiting
					? undefined
					: screen.toggle(RowFold(h, {expanded: open, label: `${verb} ${person.name}`}), 'click', fold),
				Avatar(h, {initial: person.mark.initial, url: person.mark.url}),
				Predicate.isUndefined(screen) || waiting
					? Text(h, {text: person.name})
					: RowTarget(
							h,
							{href: screen.foldHref(fold), open: link => screen.toggle(link, ROW_OPEN, fold)},
							{label: `${person.name}, ${person.line}`}
						).children(person.name),
				personLine(h, person)
			),
			Cell(h, PERSON_COLUMNS.action).children(
				waiting &&
					Predicate.isNotUndefined(screen) &&
					Option.isNone(person.answered) && [
						personAction(h, screen, person, 'deny'),
						personAction(h, screen, person, 'approve')
					]
			)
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
		return Empty(h, {symbol: sectionOf(SECTIONS, 'usage').symbol, title: NO_PEOPLE})
	}
	const standing = standingOf(people)
	return Table(h, {
		columns: [
			PERSON_COLUMNS.name,
			Predicate.isNotUndefined(options.screen) && Array.isReadonlyArrayNonEmpty(standing.waiting)
				? PERSON_COLUMNS.action
				: {...PERSON_COLUMNS.action, width: 'max-content'}
		],
		groups: [
			Array.isReadonlyArrayNonEmpty(people.waiting) &&
				TableGroup(h, {
					count: standing.waiting.length,
					key: PEOPLE_GROUPS.waiting,
					rows: Array.flatMap(people.waiting, person => personRows(h, person, options)),
					title: PEOPLE_GROUPS.waiting
				}),
			Array.isReadonlyArrayNonEmpty(people.members) &&
				TableGroup(h, {
					count: standing.members,
					key: PEOPLE_GROUPS.members,
					rows: Array.flatMap(people.members, person => personRows(h, person, options)),
					title: PEOPLE_GROUPS.members
				})
		],
		headless: true,
		key: Array.isReadonlyArrayEmpty(people.members) ? 'requests' : 'people',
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
