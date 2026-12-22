import {Array, Option} from 'effect'

import {AnswerRows} from '@deslop/components/web/answer'
import {Button, LinkButton} from '@deslop/components/web/controls'
import type {ButtonVariant} from '@deslop/components/web/controls'
import {Empty} from '@deslop/components/web/feedback'
import type {DialogOptions} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Avatar} from '@deslop/components/web/status'
import {ACTS} from '@deslop/runtime/shared/identity'
import type {PersonAct} from '@deslop/runtime/shared/identity'

import {requestPath} from './contract.ts'
import {actionLabel, answerId} from './screen.ts'
import type {PersonRow} from './screen.ts'

import {NO_PEOPLE, SECTIONS} from '#home/screen.ts'
import type {DirectoryScreen, ListedScreen} from '#identity/screen.ts'

const VARIANTS = {approve: 'primary', deny: 'default', remove: 'danger'} as const satisfies Record<
	PersonAct,
	ButtonVariant
>

// An act on a person: Deny and Allow answer a request at once, Remove asks first.
export function personAction(h: WebHost, screen: ListedScreen, person: PersonRow, act: PersonAct) {
	const disabled = screen.kind !== 'directory' || Option.isNone(screen.ask) || Option.isSome(screen.answering)
	const label = `${actionLabel(act)} ${person.handle}`
	return screen
		.choose(
			Button(h, {disabled, variant: VARIANTS[act]}).key(act).attrs({'aria-label': label, title: label}),
			'click',
			() => Option.some(answerId(act, person))
		)
		.children(actionLabel(act))
}

// Who waits for an answer, each a tap from its own row in Gateway, where alone it is denied or allowed, or everyone with access while nobody waits, as T3 Code answers it.
export function peopleAnswer(
	h: WebHost,
	people: {readonly members: readonly PersonRow[]; readonly waiting: readonly PersonRow[]},
	gateway: URL
) {
	const rows = Array.isReadonlyArrayNonEmpty(people.waiting) ? people.waiting : people.members
	if (Array.isReadonlyArrayEmpty(rows)) {
		return Empty(h, {symbol: SECTIONS[0].symbol, title: NO_PEOPLE})
	}
	return AnswerRows(
		h,
		Array.map(rows, person => ({
			end: person.waiting
				? LinkButton(h, {href: new URL(requestPath(person), gateway).href}).children('Answer')
				: person.age,
			key: person.id,
			lead: Avatar(h, {initial: person.mark.initial, url: person.mark.url}),
			note: person.waiting ? person.brief : undefined,
			title: person.name
		}))
	)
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
						ask.confirm(Button(h, {variant: 'danger'}), 'click', prompt.id).children(ACTS.remove.label)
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
