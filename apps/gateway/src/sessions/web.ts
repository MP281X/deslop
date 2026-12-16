import {Option} from 'effect'

import type {Press} from '@deslop/components/model'
import type {WebHost} from '@deslop/components/web/page'
import type {Sheet} from '@deslop/components/web/split'
import {caption} from '@deslop/components/web/styles'

import type {ListedScreen} from '#identity/screen.ts'

// The question before a browser session ends; it stays drawn while closed.
export function EndingSheet(h: WebHost, screen: ListedScreen) {
	const confirm: Press = Option.match(screen.ending, {
		onNone: () => screen.endingCancel,
		onSome: asked => (el, event) => screen.endSession(el, event, asked.id)
	})
	return {
		actions: [
			screen.endingCancel(h.button.class('split-button').attr('type', 'button'), 'click').children('Cancel'),
			confirm(h.button.class('split-button').attrs({'data-danger': '', type: 'button'}), 'click').children(
				'End session'
			)
		],
		body: Option.getOrUndefined(Option.map(screen.ending, asked => h.p.style(caption).children(asked.description))),
		dismiss: screen.endingCancel,
		label: 'End session?',
		open: Option.isSome(screen.ending),
		pending: false
	} satisfies Sheet<never>
}
