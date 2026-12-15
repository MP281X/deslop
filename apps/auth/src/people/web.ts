import {Array, Option} from 'effect'

import {Figure} from '@deslop/components/format'
import type {ToolbarOptions} from '@deslop/components/model'
import type {WebHost} from '@deslop/components/web/page'
import {quantity} from '@deslop/components/web/row'
import type {Sheet} from '@deslop/components/web/split'
import {caption, muted} from '@deslop/components/web/styles'

import {ACTS, answerId, sessionsText} from './screen.ts'
import type {AuthRow} from './screen.ts'

import type {DirectoryScreen} from '#identity/screen.ts'

// A person's active sessions as a share of all of them, `1 of 12`, or that they have none.
export function sessionsCell(h: WebHost, person: AuthRow) {
	if (person.sessions.total === 0) return h.span.style(muted).children(sessionsText(person.sessions))
	return quantity(
		h,
		person.sessions.active / person.sessions.total,
		Figure.make({prefix: '', slot: 'none', unit: '', value: sessionsText(person.sessions)}),
		{tone: 'healthy', width: 40}
	)
}

// A person's acts as labelled buttons, Deny before Approve; Deny and Remove ask first. While a write is on its way they wait.
export function actButtons(
	h: WebHost,
	person: AuthRow,
	options: {readonly choose: ToolbarOptions['choose']; readonly disabled: boolean}
) {
	return Array.map(person.acts, act =>
		options.choose(
			h.button
				.key(act)
				.class('split-button')
				.attrs({
					'aria-label': `${ACTS[act].label} ${person.handle}`,
					'data-danger': ACTS[act].destructive ? '' : undefined,
					type: 'button'
				})
				.disabled(options.disabled)
				.children(ACTS[act].label),
			'click',
			() => (options.disabled ? Option.none() : Option.some(answerId(act, person.id)))
		)
	)
}

// The question before a person is denied or removed, naming their handle.
export function AskSheet(h: WebHost, screen: DirectoryScreen) {
	return Option.flatMap(screen.ask, ask =>
		Option.map(
			ask.prompt,
			prompt =>
				({
					actions: [
						ask.cancel(h.button.class('split-button').attr('type', 'button'), 'click').children('Cancel'),
						ask
							.confirm(h.button.class('split-button').attrs({'data-danger': '', type: 'button'}), 'click', {
								act: prompt.act,
								id: prompt.id
							})
							.children(prompt.confirm)
					],
					body: h.p.style(caption).children(prompt.note),
					dismiss: ask.cancel,
					label: prompt.label,
					open: true,
					pending: false
				}) satisfies Sheet<never>
		)
	)
}
