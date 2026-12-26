import './system.css'

import {Array, Predicate, Schema} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import type {Tone} from '#src/shared/tokens.ts'

export type AnswerForm = typeof AnswerForm.Type
export const AnswerForm = Schema.Literals(['grid', 'rows'])

// Some words, in the colour of what is wrong.
export type SaidOptions = {readonly text: string; readonly tone?: Tone | undefined}

export type AnswerItemOptions<M> = {
	readonly end?: SaidOptions | undefined
	readonly graph?: View.Input<M>
	readonly key: string
	// Read in its place, where colours or signs carry some of it.
	readonly label?: string | undefined
	readonly lead?: View.Input<M>
	readonly line?: SaidOptions | undefined
	// Beside the title, such as a train's times.
	readonly note?: string | undefined
	readonly style?: Record<string, string>
	readonly title: string
}

function isWrong<M>(item: AnswerItemOptions<M>) {
	return Predicate.isNotUndefined(item.line?.tone) || Predicate.isNotUndefined(item.end?.tone)
}

// The items with what is wrong first, for an answer in no order of its own.
export function wrongFirst<M>(items: readonly AnswerItemOptions<M>[]) {
	return [...Array.filter(items, isWrong), ...Array.filter(items, Predicate.not(isWrong))]
}

function answerItem<M>(h: Html.H<M>, item: AnswerItemOptions<M>) {
	return h.li
		.key(item.key)
		.attr('aria-label', item.label)
		.style(item.style ?? {})
		.children(
			item.lead,
			h.div.children(
				h.b.children(item.title),
				Predicate.isNotUndefined(item.note) && h.span.children(item.note),
				Predicate.isNotUndefined(item.line) && h.p.attr('data-tone', item.line.tone).children(item.line.text)
			),
			item.graph,
			Predicate.isNotUndefined(item.end) &&
				h.span.class('ui-answer-end').attr('data-tone', item.end.tone).children(item.end.text)
		)
}

// As many items as fit the 420 px T3 Code gives a card on the phone, where a longer one would scroll inside the chat, and how many that leaves out of all it found.
export function fitting<A>(items: readonly A[], options: {readonly most: number; readonly total: number}) {
	const shown = Array.take(items, options.most)
	return {more: options.total - shown.length, shown}
}

// An answer in T3 Code, inside the host's own frame: everything it found at once, two across or in rows.
export function Answer<M>(
	h: Html.H<M>,
	options: {
		readonly form: AnswerForm
		readonly items: readonly AnswerItemOptions<M>[]
		// What it found, where that is more than `items`.
		readonly total?: number
	}
) {
	const total = options.total ?? options.items.length
	// In a grid that cannot hold them all, the count takes the tenth place and adds no line.
	const grid = total > 10 ? 9 : 10
	const fits = fitting(options.items, {most: options.form === 'grid' ? grid : 6, total})
	return h.ul
		.class('ui-answer')
		.attr('data-form', options.form)
		.children(
			...Array.map(fits.shown, item => answerItem(h, item)),
			fits.more > 0 && h.li.key('more').children(`${fits.more} more`)
		)
}
