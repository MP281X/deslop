import {Function, Option} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {section} from '@deslop/components/web/split'
import type {Sheet} from '@deslop/components/web/split'
import {caption} from '@deslop/components/web/styles'

import type {AuthRow} from './screen.ts'

import type {DirectoryScreen} from '#identity/screen.ts'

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
					body: h.p.style(caption).children('Their request for access is declined.'),
					dismiss: deny.cancel,
					label: prompt.label,
					open: true,
					pending: false
				}) satisfies Sheet<never>
		)
	)
}
