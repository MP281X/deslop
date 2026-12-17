import {Option, Struct} from 'effect'

import type {Press} from '@deslop/components/model'
import {Button} from '@deslop/components/web/controls'
import type {DialogOptions} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'

import type {ListedScreen} from '#identity/screen.ts'

// The question before a browser session ends; it stays drawn while closed.
export function endingDialog(h: WebHost, screen: ListedScreen) {
	const confirm: Press = Option.match(screen.ending, {
		onNone: () => screen.endingCancel,
		onSome: asked => (el, event) => screen.endSession(el, event, asked.id)
	})
	return {
		actions: [
			screen.endingCancel(Button(h), 'click').children('Cancel'),
			confirm(Button(h, {variant: 'danger'}), 'click').children('End session')
		],
		dismiss: screen.endingCancel,
		label: 'End session?',
		open: Option.isSome(screen.ending),
		pending: false,
		text: Option.getOrUndefined(Option.map(screen.ending, Struct.get('description')))
	} satisfies DialogOptions<never>
}
