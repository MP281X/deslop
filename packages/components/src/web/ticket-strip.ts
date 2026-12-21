import './system.css'

import {Function} from 'effect'

import type {Html} from 'effect/ui/html'

import {IconButton} from './controls.ts'

import type {Press} from '#src/shared/model.ts'

export function TicketStrip<M>(h: Html.H<M>) {
	return h.div.class('ui-ticket-strip')
}

export function TicketOpen<M>(h: Html.H<M>, label: string, options: {readonly code: boolean}) {
	return h.button
		.class(options.code ? 'ui-ticket-code' : 'ui-ticket-card')
		.attrs({'aria-haspopup': 'dialog', 'aria-label': label, type: 'button'})
}

export function TicketViewer<M>(h: Html.H<M>, label: string, dismiss: Press) {
	return dismiss(
		h.dialog.modal(true).attr('aria-label', label).on('cancel', Function.constUndefined, {preventDefault: 'always'}),
		'cancel'
	)
		.class('ui-ticket-viewer')
		.children(dismiss(IconButton(h, {label: 'Close', symbol: 'xmark'}), 'click'))
}
