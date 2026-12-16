import {Option} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import type {Sheet} from '@deslop/components/web/split'
import {caption} from '@deslop/components/web/styles'

import type {DirectoryScreen} from '#identity/screen.ts'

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
