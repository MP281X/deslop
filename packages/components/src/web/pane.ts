import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {RestoreSheetFocus} from './focus.ts'
import {ReadStatus} from './status.ts'
import {webStyle} from './style.ts'

import {colors, workbenchStyles} from '#src/shared/styles.ts'

// The page under its title bar, which says when the device is offline.
export function Layout<M, R>(h: Html.H<M>, options: {content: View.Input<M, R>; title: string}) {
	return h.main
		.onMount(RestoreSheetFocus({}))
		.style({
			...webStyle(workbenchStyles.frame),
			color: colors.ink,
			flexDirection: 'column',
			fontFamily: 'var(--font-sans)',
			height: '100%',
			overflow: 'hidden'
		})
		.children(
			h.div
				.class('design-dock design-list-dock design-workspace-bar')
				.children(
					h.header
						.class('design-pane-title')
						.children(
							h.div.style({minWidth: '0'}).children(h.h1.class('design-workspace-title').children(options.title)),
							ReadStatus(h, {})
						)
				),
			options.content
		)
}
