import {Function, Option} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {avatar, row, section} from '@deslop/components/web/split'
import type {Sheet} from '@deslop/components/web/split'

import {Mark} from './screen.ts'
import type {AuthRow} from './screen.ts'

import type {DirectoryScreen} from '#identity/screen.ts'

// A person's picture in a circle, or their initial where they have none.
export function personMark(h: WebHost, person: AuthRow) {
	const found = Option.liftPredicate(person.mark, Mark.isAnyOf(['Avatar']))
	return avatar(h, {
		initial: Option.match(found, {onNone: Function.constant(''), onSome: mark => mark.initial}),
		url: Option.flatMap(found, mark => mark.url)
	})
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
							.confirm(h.button.class('split-button').attrs({'data-danger': '', type: 'button'}), 'click')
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
