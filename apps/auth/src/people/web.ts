import {Function, Option} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {facts} from '@deslop/components/web/split'
import type {Sheet} from '@deslop/components/web/split'
import {caption} from '@deslop/components/web/styles'

import type {AuthRow} from './screen.ts'

import type {DirectoryScreen} from '#identity/screen.ts'

// A person's role in its colour: waiting for an answer in amber, Admin in blue, Member in green.
export function roleMark(h: WebHost, person: AuthRow) {
	if (person.waiting) return Row.State(h, 'warning', 'Waiting')
	return Row.Status(h, {tone: person.facts.role === 'Admin' ? 'progress' : 'healthy'}).children(person.facts.role)
}

// A person's page: their handle, how they sign in, and when they asked to join or since when they have been in. Approve and Deny are its header's.
export function personPage(h: WebHost, person: AuthRow) {
	return facts(h, 'person', [
		{label: 'Handle', symbol: 'info.circle', value: person.facts.username},
		{label: 'Sign-in', symbol: person.facts.signIn === 'GitHub' ? 'globe' : 'lock', value: person.facts.signIn},
		{
			label: person.waiting ? 'Requested' : 'Joined',
			symbol: 'clock',
			value: Option.getOrElse(person.item.trailing, Function.constant('—'))
		}
	])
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
