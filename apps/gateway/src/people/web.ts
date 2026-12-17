import {Option} from 'effect'

import {Button} from '@deslop/components/web/controls'
import type {DialogOptions} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'

import type {DirectoryScreen} from '#identity/screen.ts'

// The question before a person is removed, naming their handle.
export function askDialog(h: WebHost, screen: DirectoryScreen) {
	return Option.flatMap(screen.ask, ask =>
		Option.map(
			ask.prompt,
			prompt =>
				({
					actions: [
						ask.cancel(Button(h), 'click').children('Cancel'),
						ask
							.confirm(Button(h, {variant: 'danger'}), 'click', {act: prompt.act, id: prompt.id})
							.children(prompt.confirm)
					],
					body: h.p.children(prompt.note),
					dismiss: ask.cancel,
					label: prompt.label,
					open: true,
					pending: false
				}) satisfies DialogOptions<never>
		)
	)
}
