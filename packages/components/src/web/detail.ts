import './system.css'

import {Array, Match, Option, Predicate, Schema} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Icon} from './icon.ts'

import {countFormat} from '#src/shared/format.ts'
import type {SymbolName} from '#src/shared/model.ts'

export type BlockOptions = {
	// Rows or a table that run to the column's edges, the label keeping the gutter.
	readonly flush?: boolean | undefined
	readonly key: string
	// What the block is, in a quiet line over it, such as CPU · 24 h.
	readonly label?: string | undefined
	// Several readouts, a meter and lines under one label, each a step apart, as one card.
	readonly stack?: boolean | undefined
}

// A block of the detail, parted from the next by a hairline.
export function Block<M>(h: Html.H<M>, options: BlockOptions) {
	return h.section
		.key(options.key)
		.class('ui-block')
		.attrs({
			'aria-label': options.label,
			'data-flush': options.flush === true ? '' : undefined,
			'data-stack': options.stack === true ? '' : undefined
		})
}

export type BlockLabelOptions<M> = {
	readonly count?: number | undefined
	readonly label?: string | undefined
	// Before the label: what it belongs to, such as an app's mark.
	readonly lead?: View.Input<M>
	// At the label's end: what holds for the whole block, or its one control.
	readonly trailing?: View.Input<M>
}

// The block's label line, the first child of a block that has one.
export function BlockLabel<M>(h: Html.H<M>, options: BlockLabelOptions<M>) {
	if (Predicate.isUndefined(options.label) && Predicate.isUndefined(options.trailing)) return false
	return h.h2
		.class('ui-block-label')
		.children(
			options.lead,
			Predicate.isNotUndefined(options.label) && h.span.children(options.label),
			Predicate.isNotUndefined(options.count) && h.span.class('ui-count').children(countFormat.format(options.count)),
			Predicate.isNotUndefined(options.trailing) && h.span.children(options.trailing)
		)
}

// An item with a side column at its end where the pane has room for both, such as a note's words with its pictures; elsewhere the side comes after.
export function Columns<M>(
	h: Html.H<M>,
	options: {readonly main: View.Input<M>; readonly side: View.Input<M>; readonly sideLabel: string}
) {
	return h.div
		.class('ui-columns')
		.children(
			h.div.key('main').children(options.main),
			h.aside.key('side').attr('aria-label', options.sideLabel).children(options.side)
		)
}

// A block with its label and what it holds.
export function Section<M>(
	h: Html.H<M>,
	options: BlockOptions & BlockLabelOptions<M> & {readonly body: View.Input<M>}
) {
	return Block(h, options).children(BlockLabel(h, options), options.body)
}

// One fact: its label, after the symbol that names its kind where it has one, and its value.
export type FactOptions<M> = {
	// What tells the fact apart where labels repeat, such as each of an app's ports; the label otherwise.
	readonly key?: string | undefined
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
					.key(`${fact.key ?? fact.label}:label`)
					.children(
						Option.getOrUndefined(Option.map(Option.fromUndefinedOr(fact.symbol), symbol => Icon(h, symbol, 14))),
						fact.label
					),
				h.dd.key(fact.key ?? fact.label).children(fact.value)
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
		.attr('data-context', Predicate.isNotUndefined(options.context) ? '' : undefined)
		.children(
			h.b.children(options.value, Predicate.isNotUndefined(options.unit) && h.i.children(options.unit)),
			Predicate.isNotUndefined(options.context) && h.span.class('ui-meta').children(options.context)
		)
}

// A link out of the app inside prose or facts, which reads as the text it sits in and opens in a new tab.
export function ExternalLink<M>(
	h: Html.H<M>,
	options: {readonly href: string; readonly label?: string | undefined; readonly title?: string | undefined}
) {
	return h.a.attrs({
		'aria-label': options.label,
		href: options.href,
		rel: 'noreferrer',
		target: '_blank',
		title: options.title
	})
}

// Prose an item carries, such as a saved article, set for reading, built from the Prose parts below.
export function Prose<M>(h: Html.H<M>) {
	return h.div.class('ui-prose')
}

// What a block of prose is: the item's title, a heading, a subheading, a paragraph or a quote.
export type ProseKind = typeof ProseKind.Type
export const ProseKind = Schema.Literals(['title', 'heading', 'subheading', 'paragraph', 'quote'])

// A block of prose of its kind, holding its words.
export function ProseText<M>(h: Html.H<M>, kind: ProseKind) {
	return Match.value(kind).pipe(
		Match.when('title', () => h.h2),
		Match.when('heading', () => h.h3),
		Match.when('subheading', () => h.h4),
		Match.when('paragraph', () => h.p),
		Match.when('quote', () => h.blockquote),
		Match.exhaustive
	)
}

// A list in prose, bulleted or numbered, each item a `ProseItem`.
export type ProseListKind = typeof ProseListKind.Type
export const ProseListKind = Schema.Literals(['list', 'ordered'])

export function ProseList<M>(h: Html.H<M>, kind: ProseListKind) {
	return kind === 'ordered' ? h.ol : h.ul
}

export function ProseItem<M>(h: Html.H<M>) {
	return h.li
}

// Words set apart inside a line of prose: bold, italic or code.
export type ProseStyle = typeof ProseStyle.Type
export const ProseStyle = Schema.Literals(['bold', 'code', 'italic'])

export function ProseStyled<M>(h: Html.H<M>, style: ProseStyle) {
	return Match.value(style).pipe(
		Match.when('bold', () => h.strong),
		Match.when('code', () => h.code),
		Match.when('italic', () => h.em),
		Match.exhaustive
	)
}

// Code inside prose, kept as written.
export function ProseCode<M>(h: Html.H<M>, text: string) {
	return h.pre.children(h.code.children(text))
}

// A break between parts of prose.
export function ProseRule<M>(h: Html.H<M>) {
	return h.hr
}

// A line of chips or links that wraps as it needs.
export function Wrap<M>(h: Html.H<M>) {
	return h.div.class('ui-wrap')
}

// Items stacked on the grid, such as a form's fields. With `beside`, only shown while the list stands beside the page or an item is open: folded, where the list follows the page in one scroll, a long part such as every route would push it out of reach.
export function Stack<M>(h: Html.H<M>, options: {readonly beside?: boolean | undefined} = {}) {
	return h.div.class('ui-stack').attr('data-beside-list', options.beside === true ? '' : undefined)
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

// A page of a preview drawn as a picture, such as a ticket's scan.
export function PreviewImage<M>(h: Html.H<M>, options: {readonly alt: string; readonly src: string}) {
	return h.img.attrs({alt: options.alt, src: options.src})
}

// A document the browser draws in the preview, such as a ticket's PDF.
export function PreviewFrame<M>(h: Html.H<M>, options: {readonly src: string; readonly title: string}) {
	return h.iframe.attrs({src: options.src, title: options.title})
}
