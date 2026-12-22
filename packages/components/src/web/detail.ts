import './system.css'

import {Array, Match, Predicate, Schema} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {countFormat} from '#src/shared/format.ts'

export type BlockLabelOptions<M> = {
	readonly count?: number | undefined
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

// A link out of the app inside prose or facts, which reads as the text it sits in and opens in a new tab.
export function ExternalLink<M>(h: Html.H<M>, options: {readonly href: string; readonly title?: string | undefined}) {
	return h.a.attrs({href: options.href, rel: 'noreferrer', target: '_blank', title: options.title})
}

// Prose an item carries, such as a saved article, set for reading, built from the Prose parts below.
export function Prose<M>(h: Html.H<M>) {
	return h.div.class('ui-prose')
}

// What a block of prose is: a heading, a subheading, a paragraph or a quote.
export type ProseKind = typeof ProseKind.Type
export const ProseKind = Schema.Literals(['heading', 'subheading', 'paragraph', 'quote'])

// A block of prose of its kind, holding its words.
export function ProseText<M>(h: Html.H<M>, kind: ProseKind) {
	return Match.value(kind).pipe(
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

// A line of chips or links that wraps as it needs.
export function Wrap<M>(h: Html.H<M>) {
	return h.div.class('ui-wrap')
}

// Items stacked on the grid, such as a form's fields. With `beside`, only shown while the list stands beside the page or an item is open: folded, where the list follows the page in one scroll, a long part such as every route would push it out of reach.
export function Stack<M>(h: Html.H<M>, options: {readonly beside?: boolean | undefined} = {}) {
	return h.div.class('ui-stack').attr('data-beside-list', options.beside === true ? '' : undefined)
}

// A page of a preview drawn as a picture, such as a ticket's scan.
export function PreviewImage<M>(h: Html.H<M>, options: {readonly alt: string; readonly src: string}) {
	return h.img.attrs({alt: options.alt, src: options.src})
}

// A document the browser draws in the preview, such as a ticket's PDF.
export function PreviewFrame<M>(h: Html.H<M>, options: {readonly src: string; readonly title: string}) {
	return h.iframe.attrs({src: options.src, title: options.title})
}
