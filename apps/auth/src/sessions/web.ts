import {Option, Struct} from 'effect'

import type {Press} from '@deslop/components/model'
import type {WebHost} from '@deslop/components/web/page'
import type {Sheet} from '@deslop/components/web/split'

import type {ListedScreen} from '#identity/screen.ts'

// The question before a browser session ends; it stays drawn while closed.
export function EndingSheet(h: WebHost, screen: ListedScreen) {
	const idle = Option.getOrUndefined(Option.filter(screen.idle, Struct.get('asked')))
	const confirm: Press = Option.match(screen.ending, {
		onNone: () => screen.endingCancel,
		onSome: asked => (el, event) => screen.endSession(el, event, asked.id)
	})
	return {
		actions: [
			screen.endingCancel(h.button.class('split-button').attr('type', 'button'), 'click').children('Cancel'),
			(idle?.confirm ?? confirm)(
				h.button.class('split-button').attrs({'data-danger': '', type: 'button'}),
				'click'
			).children(idle?.action ?? 'End session')
		],
		body: h.p.children(
			idle?.description ?? Option.getOrUndefined(Option.map(screen.ending, Struct.get('description')))
		),
		dismiss: screen.endingCancel,
		label: idle?.title ?? 'End session?',
		open: idle?.asked === true || Option.isSome(screen.ending),
		pending: false
	} satisfies Sheet<never>
}
