import {Option} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {ControlButton, Notice} from './controls.ts'
import {Layout} from './pane.ts'
import {actionLabel} from './status.ts'

import type {Components} from '#src/shared/components.ts'
import type {PaneLeaf} from '#src/shared/model.ts'
import {colors} from '#src/shared/styles.ts'

// The drawing for one app on the web.
export function webComponents<M>(): Components<Html.H<M>, PaneLeaf<View.Input<M>>, View.Content<M>> {
	return {
		button: (h, options) =>
			options
				.press(ControlButton(h, {destructive: options.destructive, disabled: options.disabled}), 'click')
				.children(actionLabel(options.label)),
		layout: (h, options) => Layout(h, {content: options.content, title: document.title}),
		// A message with nothing to press is one the screen waits on, such as a sign-in; failed and empty states sit centred in their pane.
		message: (h, options, actions) =>
			h.div
				.class('design-message')
				.style({
					alignItems: 'center',
					boxSizing: 'border-box',
					display: 'flex',
					flex: '1',
					flexDirection: 'column',
					gap: '8px',
					justifyContent: 'center',
					minHeight: '100%',
					padding: '20px',
					textAlign: 'center'
				})
				.children(
					h.p.attr('role', 'status').style({fontWeight: '600', margin: '0'}).children(options.title),
					options.cause !== undefined && h.p.style({margin: '0'}).children(options.cause),
					options.kind === 'busy' && h.progress.attr('aria-label', options.title),
					...actions
				),
		notice: Notice
	}
}

// A sign-out the server did not confirm can leave an admitted account usable; the web keeps the warning over the content, where the iPhone shows `accountAlert`.
export function accountNotice<M>(h: Html.H<M>, notice: Option.Option<string>) {
	return Option.map(notice, text =>
		h.div
			.style({
				backgroundColor: colors.surface,
				borderColor: colors.rule,
				borderRadius: '8px',
				borderWidth: '1px',
				bottom: '40px',
				left: '12px',
				pointerEvents: 'none',
				position: 'absolute',
				right: '12px',
				zIndex: '1'
			})
			.children(Notice(h, text))
	)
}
