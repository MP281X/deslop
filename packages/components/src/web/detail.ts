import './system.css'

import {Array, Predicate} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

export type BlockLabelOptions<M> = {
	readonly label?: string | undefined
	// At the label's end: what holds for the whole block, or its one control.
	readonly trailing?: View.Input<M>
}

// The block's label line, the first child of a block that has one.
export function BlockLabel<M>(h: Html.H<M>, options: BlockLabelOptions<M>) {
	if (Predicate.isUndefined(options.label) && Predicate.isUndefined(options.trailing)) return false
	return h.h2
		.class('ui-block-label')
		.children(
			Predicate.isNotUndefined(options.label) && h.span.children(options.label),
			Predicate.isNotUndefined(options.trailing) && h.span.children(options.trailing)
		)
}

// One fact: its label, and its value.
export type FactOptions<M> = {readonly label: string; readonly value: View.Input<M>}

// What an item is, as labels and their values, such as its port and uptime.
export function Facts<M>(h: Html.H<M>, key: string, rows: readonly FactOptions<M>[]) {
	return h.dl
		.key(key)
		.class('ui-facts')
		.children(
			Array.flatMap(rows, fact => [
				h.dt.key(`${fact.label}:label`).children(fact.label),
				h.dd.key(fact.label).children(fact.value)
			])
		)
}

// A page of a preview drawn as a picture, such as a ticket's scan.
export function PreviewImage<M>(h: Html.H<M>, options: {readonly alt: string; readonly src: string}) {
	return h.img.attrs({alt: options.alt, src: options.src})
}

// A document the browser draws in the preview, such as a ticket's PDF.
export function PreviewFrame<M>(h: Html.H<M>, options: {readonly src: string; readonly title: string}) {
	return h.iframe.attrs({src: options.src, title: options.title})
}
