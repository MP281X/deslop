import './system.css'
import './reader.css'

import type {Html} from 'effect/ui/html'

import type {Space} from '#src/shared/tokens.ts'

export function Canvas<M>(h: Html.H<M>) {
	return h.main.class('ui-reader')
}

export function Bar<M>(h: Html.H<M>) {
	return h.header.class('ui-bar')
}

export function BarStart<M>(h: Html.H<M>) {
	return h.div.class('ui-bar-start')
}

export function Subtitle<M>(h: Html.H<M>) {
	return h.span.class('ui-subtitle')
}

export function Stage<M>(h: Html.H<M>) {
	return h.div.class('ui-reader-page')
}

export function Ribbon<M>(h: Html.H<M>) {
	return h.div.class('ui-strip')
}

export function Spread<M>(h: Html.H<M>) {
	return h.div.class('ui-paper')
}

export function Page<M>(h: Html.H<M>) {
	return h.div.class('ui-leaf')
}

export function PageMessage<M>(h: Html.H<M>, options: {readonly gap: Space}) {
	return h.span.class('ui-page-status').style({gap: `${options.gap}px`})
}
