import {Option} from 'effect'

import {Control} from '@deslop/components/model'
import type {Press} from '@deslop/components/model'
import type {WebHost} from '@deslop/components/web/page'
import type {Sheet} from '@deslop/components/web/split'
import {splitCaption} from '@deslop/components/web/styles/split'

import {endId} from './screen.ts'

import type {BoardRow} from '#home/screen.ts'
import type {ListedScreen} from '#identity/screen.ts'

// The detail's way to end another browser session; its row in the list asks the same question. Ending it is destructive, so it reads red.
export function endAction(session: BoardRow) {
	return Control.cases.Command.make({
		destructive: true,
		id: endId('page', session.id),
		label: 'End session',
		symbol: Option.some('trash')
	})
}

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
		body: Option.getOrUndefined(
			Option.map(screen.ending, asked => h.p.class('split-caption').style(splitCaption).children(asked.description))
		),
		dismiss: screen.endingCancel,
		label: 'End session?',
		open: Option.isSome(screen.ending),
		pending: false
	} satisfies Sheet<never>
}
