import type {Html} from 'effect/ui/html'

export function MediaImage<M>(h: Html.H<M>) {
	return h.img.attr('draggable', 'false')
}

export function Hidden<M>(h: Html.H<M>) {
	return h.span.class('ui-hidden')
}

export function Dot<M>(h: Html.H<M>) {
	return h.b
}

export function Blank<M>(h: Html.H<M>) {
	return h.i
}

export function Inline<M>(h: Html.H<M>) {
	return h.span
}

export function Strong<M>(h: Html.H<M>) {
	return h.strong
}

export function Paragraph<M>(h: Html.H<M>) {
	return h.p
}

export function Heading<M>(h: Html.H<M>) {
	return h.h2
}

export function Struck<M>(h: Html.H<M>) {
	return h.s
}

export function Meta<M>(h: Html.H<M>) {
	return h.small
}

export function Caption<M>(h: Html.H<M>) {
	return h.figcaption
}
