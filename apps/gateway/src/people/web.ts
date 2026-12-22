import {Array, Option, Predicate} from 'effect'

import type {SymbolName} from '@deslop/components/model'
import {sectionOf} from '@deslop/components/sections'
import {Icon} from '@deslop/components/web'
import type {LogoName} from '@deslop/components/web'
import {Button} from '@deslop/components/web/controls'
import type {ButtonVariant} from '@deslop/components/web/controls'
import {Empty} from '@deslop/components/web/feedback'
import type {DialogOptions} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Avatar} from '@deslop/components/web/status'
import {Cell, Meta, Table, TableGroup, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'
import type {PersonAct} from '@deslop/runtime/shared/identity'

import {actionLabel, answerId} from './screen.ts'
import type {PersonRow, SignIn} from './screen.ts'

import {NO_PEOPLE, PEOPLE_GROUPS, SECTIONS} from '#home/screen.ts'
import type {DirectoryScreen, ListedScreen} from '#identity/screen.ts'

const VARIANTS = {approve: 'primary', deny: 'default', remove: 'danger'} as const satisfies Record<
	PersonAct,
	ButtonVariant
>

// Where a request signed in from, as a mark in the line's ink: GitHub's logo, or the globe for any other sign-in.
const SIGN_IN_MARKS = {GitHub: 'github', Tailnet: 'globe'} as const satisfies Record<SignIn, SymbolName | LogoName>

// A person's name and line, then the one answer their row asks for: Allow and Deny for a request.
const PERSON_COLUMNS = {
	action: {end: true, label: 'Answer', width: 'max-content'},
	name: {label: 'Person', width: 'minmax(0, 1fr)'}
} satisfies Record<string, ColumnOptions>

// An act on a person: Deny and Allow answer a request at once, Remove asks first.
export function personAction(h: WebHost, screen: ListedScreen, person: PersonRow, act: PersonAct) {
	const disabled = screen.kind !== 'directory' || Option.isNone(screen.ask) || Option.isSome(screen.answering)
	const label = `${actionLabel(act)} ${person.handle}`
	return screen
		.choose(
			Button(h, {disabled, variant: VARIANTS[act]}).key(act).attrs({'aria-label': label, title: label}),
			'click',
			() => Option.some(answerId(act, person.id))
		)
		.children(actionLabel(act))
}

// The line under a name: a request's sign-in mark and how long it has waited, such as `1h`, on one line however narrow; a member's where they signed in and when they were last active.
function personLine(h: WebHost, person: PersonRow) {
	if (person.role !== 'Waiting') return Meta(h, person.line)
	return Meta(h, '')
		.attrs({'aria-label': person.line, role: 'img', title: person.line})
		.children(Icon(h, SIGN_IN_MARKS[person.source], 12), ` ${person.brief}`)
}

// A person's row: a request answers from it with Deny and Allow, and once answered says so in place until the directory reflects it. An MCP view passes no screen and reads it only.
export function personRow(h: WebHost, person: PersonRow, options: {readonly screen?: ListedScreen} = {}) {
	return TableRow(h, {
		busy: Predicate.isNotUndefined(options.screen) && Option.contains(options.screen.answering, person.id),
		key: person.id,
		// A request's name wraps whole, so two long handles never read alike; the line under it keeps one line.
		lines: 1,
		wrap: person.waiting
	}).children(
		Cell(h, PERSON_COLUMNS.name, {name: true}).children(
			Avatar(h, {initial: person.mark.initial, url: person.mark.url}),
			Text(h, {text: person.name}),
			personLine(h, person)
		),
		Cell(h, PERSON_COLUMNS.action).children(
			person.waiting &&
				Predicate.isNotUndefined(options.screen) &&
				Option.isNone(person.answered) && [
					personAction(h, options.screen, person, 'deny'),
					personAction(h, options.screen, person, 'approve')
				]
		)
	)
}

// The sign-ins waiting, then everyone else with access, each group counted, as an MCP view reads them.
export function peopleTable(
	h: WebHost,
	people: {readonly members: readonly PersonRow[]; readonly waiting: readonly PersonRow[]}
) {
	if (Array.isReadonlyArrayEmpty(people.waiting) && Array.isReadonlyArrayEmpty(people.members)) {
		return Empty(h, {symbol: sectionOf(SECTIONS, 'usage').symbol, title: NO_PEOPLE})
	}
	return Table(h, {
		columns: [PERSON_COLUMNS.name, PERSON_COLUMNS.action],
		groups: Array.map(
			['waiting', 'members'] as const,
			group =>
				Array.isReadonlyArrayNonEmpty(people[group]) &&
				TableGroup(h, {
					count: people[group].length,
					key: PEOPLE_GROUPS[group],
					rows: Array.map(people[group], person => personRow(h, person)),
					title: PEOPLE_GROUPS[group]
				})
		),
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
