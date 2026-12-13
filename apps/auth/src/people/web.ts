import {Array, Filter, Function, Option} from 'effect'

import type {View} from 'effect/ui'

import type {WebHost} from '@deslop/components/web/page'
import {avatar, row, section} from '@deslop/components/web/split'
import type {RowMark, Sheet} from '@deslop/components/web/split'

import {waitingLine} from './screen.ts'
import type {AuthRow} from './screen.ts'

import type {DirectoryScreen} from '#identity/screen.ts'

const WARNING = 'var(--design-warning)'

// A person's row: their picture and name, and for someone waiting that they ask to join and for how long, in the warning colour. Where it leads and what it does, the web app and the MCP view each give it.
export function personRow(
	h: WebHost,
	person: AuthRow,
	place: {
		readonly action?: View.Input<never>
		readonly active?: RowMark | undefined
		readonly id: string
		readonly link?: Parameters<typeof row<never>>[1]['link']
	}
) {
	return row(h, {
		...place,
		color: person.waiting ? WARNING : undefined,
		mark: avatar(h, person.mark),
		name: person.item.title,
		subtitle: waitingLine(person),
		value: person.waiting ? Option.getOrUndefined(person.item.trailing) : undefined
	})
}

// Who waits for an answer, untitled and first, and everyone else under People; either is false when nobody is in it.
export function peopleSections(
	h: WebHost,
	people: readonly AuthRow[],
	draw: (person: AuthRow) => ReturnType<typeof row<never>>
) {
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
		row(h, {
			id: 'since',
			name: person.waiting ? 'Requested' : 'Joined',
			value: Option.getOrElse(person.item.trailing, Function.constant('—'))
		})
	)
}

// The question before a waiting person is turned away; only its answers close it.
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
					body: h.p.class('split-caption').children('Their request for access is declined.'),
					dismiss: deny.cancel,
					dismissible: false,
					label: prompt.label,
					open: true
				}) satisfies Sheet<never>
		)
	)
}
