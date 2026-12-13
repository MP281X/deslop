import {String, Array, Filter, Function, Option, Predicate} from 'effect'

import type {View} from 'effect/ui'

import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {section} from '@deslop/components/web/split'
import type {Sheet} from '@deslop/components/web/split'
import {splitCaption} from '@deslop/components/web/styles/split'

import {waitingLine} from './screen.ts'
import type {AuthRow} from './screen.ts'

import type {DirectoryScreen} from '#identity/screen.ts'

// A person's row: their picture and name, and for someone waiting that they ask to join and for how long, in the warning colour. What it does, the MCP view gives it.
export function personRow(h: WebHost, person: AuthRow, action: View.Input<never>) {
	const title = Row.Title(h, {text: person.item.title, tone: person.waiting ? 'warning' : undefined})
	const line = waitingLine(person)
	const value = person.waiting ? Option.getOrUndefined(person.item.trailing) : undefined
	return Row.Root(h, {key: person.item.id}).children(
		Row.Content(h).children(
			Row.Avatar(h, person.mark),
			Predicate.isUndefined(line) || String.isEmpty(line)
				? title
				: Row.Labels(h).children(title, Row.Line(h).children(line)),
			Predicate.isNotUndefined(value) && !String.isEmpty(value) && Row.Value(h, {text: value})
		),
		action
	)
}

// Who waits for an answer, untitled and first, and everyone else under People; either is false when nobody is in it.
export function peopleSections(h: WebHost, people: readonly AuthRow[], draw: (person: AuthRow) => View.Content<never>) {
	const [members, waiting] = Array.partition(
		people,
		Filter.fromPredicate((person: AuthRow) => !person.waiting)
	)
	return {
		members: Array.isReadonlyArrayNonEmpty(members) && section(h, 'people', 'People', Array.map(members, draw)),
		waiting: Array.isReadonlyArrayNonEmpty(waiting) && section(h, 'answer', '', Array.map(waiting, draw))
	}
}

// A person's page: when they asked to join, or since when they have been in. Approve and Deny are its header menu's.
export function personPage(h: WebHost, person: AuthRow) {
	return section(
		h,
		'person',
		'',
		Row.Root(h, {key: 'since'}).children(
			Row.Content(h).children(
				Row.Title(h, {text: person.waiting ? 'Requested' : 'Joined'}),
				Row.Value(h, {text: Option.getOrElse(person.item.trailing, Function.constant('—'))})
			)
		)
	)
}

// The question before a waiting person is turned away.
export function DenySheet(h: WebHost, screen: DirectoryScreen) {
	return Option.flatMap(screen.deny, deny =>
		Option.map(
			deny.prompt,
			prompt =>
				({
					actions: [
						deny.cancel(h.button.class('split-button').attr('type', 'button'), 'click').children('Cancel'),
						deny
							.confirm(h.button.class('split-button').attrs({'data-danger': '', type: 'button'}), 'click', prompt.id)
							.children('Deny')
					],
					body: h.p.class('split-caption').style(splitCaption).children('Their request for access is declined.'),
					dismiss: deny.cancel,
					label: prompt.label,
					open: true,
					pending: false
				}) satisfies Sheet<never>
		)
	)
}
