import {Array, Option, Predicate} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Icon} from './icon.ts'

import {countFormat} from '#src/shared/format.ts'
import type {SymbolName} from '#src/shared/model.ts'
import type {Tone} from '#src/shared/tokens.ts'

export type BlockOptions<M> = {
	readonly count?: number | undefined
	// Rows or a table that run to the column's edges, the label keeping the gutter.
	readonly flush?: boolean | undefined
	readonly key: string
	// What the block is, in a quiet line over it, such as CPU · 24 h.
	readonly label?: string | undefined
	// At the label's end: what holds for the whole block, or its one control.
	readonly trailing?: View.Input<M>
}

// A block of the detail, parted from the next by a hairline.
export function Block<M>(h: Html.H<M>, options: BlockOptions<M>) {
	return h.section
		.key(options.key)
		.class('ui-block')
		.attrs({'aria-label': options.label, 'data-flush': options.flush === true ? '' : undefined})
}

export type BlockLabelOptions<M> = {
	readonly count?: number | undefined
	readonly label?: string | undefined
	readonly trailing?: View.Input<M>
}

// The block's label line, the first child of a block that has one.
export function BlockLabel<M>(h: Html.H<M>, options: BlockLabelOptions<M>) {
	if (Predicate.isUndefined(options.label) && Predicate.isUndefined(options.trailing)) return false
	return h.h2
		.class('ui-block-label')
		.children(
			Predicate.isNotUndefined(options.label) && h.span.children(options.label),
			Predicate.isNotUndefined(options.count) && h.span.class('ui-count').children(countFormat.format(options.count)),
			Predicate.isNotUndefined(options.trailing) && h.span.children(options.trailing)
		)
}

// A block with its label and what it holds.
export function Section<M>(h: Html.H<M>, options: BlockOptions<M> & {readonly body: View.Input<M>}) {
	return Block(h, options).children(BlockLabel(h, options), options.body)
}

// One fact: its label, after the symbol that names its kind where it has one, and its value.
export type FactOptions<M> = {
	readonly label: string
	readonly symbol?: SymbolName | undefined
	readonly value: View.Input<M>
}

// What an item is, as labels and their values, such as its port and uptime.
export function Facts<M>(h: Html.H<M>, key: string, rows: readonly FactOptions<M>[]) {
	return h.dl
		.key(key)
		.class('ui-facts')
		.children(
			Array.flatMap(rows, fact => [
				h.dt
					.key(`${fact.label}:label`)
					.children(
						Option.getOrUndefined(Option.map(Option.fromUndefinedOr(fact.symbol), symbol => Icon(h, symbol, 14))),
						fact.label
					),
				h.dd.key(fact.label).children(fact.value)
			])
		)
}

// A figure at 24 px with its unit and, beside it, what it means, such as avg 26 % · peak 61 %.
export function Readout<M>(
	h: Html.H<M>,
	options: {readonly context?: string | undefined; readonly unit?: string | undefined; readonly value: string}
) {
	return h.p
		.class('ui-readout')
		.children(
			h.b.children(options.value, Predicate.isNotUndefined(options.unit) && h.i.children(options.unit)),
			Predicate.isNotUndefined(options.context) && h.span.class('ui-meta').children(options.context)
		)
}

export type ReadoutOptions = {readonly label: string; readonly tone?: Tone | undefined; readonly value: string}

// Several figures side by side, each under its label, such as a metric's count, sum and rate.
export function Readouts<M>(h: Html.H<M>, key: string, items: readonly ReadoutOptions[]) {
	if (Array.isReadonlyArrayEmpty(items)) return false
	return h.div
		.key(key)
		.class('ui-readouts')
		.children(
			Array.map(items, item =>
				h.div
					.key(item.label)
					.children(
						h.small.children(item.label),
						h.p.class('ui-readout').children(h.b.attr('data-tone', item.tone).children(item.value))
					)
			)
		)
}

// Prose an item carries, such as a saved article, set for reading.
export function Prose<M>(h: Html.H<M>) {
	return h.div.class('ui-prose')
}

// A line of chips or links that wraps as it needs.
export function Wrap<M>(h: Html.H<M>) {
	return h.div.class('ui-wrap')
}

// Items stacked on the grid, such as a form's fields.
export function Stack<M>(h: Html.H<M>) {
	return h.div.class('ui-stack')
}

// Code or a payload, kept as written.
export function Code<M>(h: Html.H<M>) {
	return h.pre.class('ui-code')
}

// A detail with nothing chosen yet, such as Choose an app.
export function Placeholder<M>(h: Html.H<M>, text: string) {
	return h.div.class('ui-placeholder').children(h.p.children(text))
}

// A picture or document that fills the detail, such as a ticket; zoomed, it shows at its own size.
export function Preview<M>(h: Html.H<M>, options: {readonly zoomed?: boolean} = {}) {
	return h.div.class('ui-preview').attr('data-zoomed', options.zoomed === true ? '' : undefined)
}
