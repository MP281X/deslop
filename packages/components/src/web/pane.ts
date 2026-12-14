import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {RestoreSheetFocus} from './focus.ts'
import {ReadStatus} from './status.ts'

import {colors} from '#src/shared/styles.ts'
import {breaks, row, wraps} from '#src/web/styles.ts'

// The page under its title bar, which says when the device is offline.
export function Layout<M, R>(h: Html.H<M>, options: {content: View.Input<M, R>; title: string}) {
	return h.main
		.onMount(RestoreSheetFocus({}))
		.style({
			backgroundColor: colors.canvas,
			color: colors.ink,
			display: 'flex',
			flex: '1',
			flexDirection: 'column',
			fontFamily: 'var(--font-sans)',
			height: '100%',
			minHeight: '0px',
			overflow: 'hidden'
		})
		.children(
			h.div
				.class('design-dock design-list-dock design-workspace-bar')
				.style({
					...wraps,
					alignItems: 'center',
					borderBottom: '1px solid var(--design-rule)',
					boxSizing: 'border-box',
					containerName: 'design-dock',
					containerType: 'inline-size',
					gap: '6px',
					minHeight: '44px',
					order: '-1',
					padding: '6px 12px'
				})
				.children(
					h.header
						.class('design-pane-title')
						.style({...row, ...breaks, gap: '12px'})
						.children(
							h.div
								.style({minWidth: '0'})
								.children(h.h1.style({fontSize: '14px', lineHeight: '20px', margin: '0'}).children(options.title)),
							ReadStatus(h, {})
						)
				),
			options.content
		)
}
