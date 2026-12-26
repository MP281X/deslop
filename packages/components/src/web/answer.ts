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

// Keep the card within five grid lines or six rows. On overflow the ninth item spans the last line.
export function Answer<M>(
	h: Html.H<M>,
	options: {readonly form: AnswerForm; readonly items: readonly AnswerItemOptions<M>[]}
) {
	const grid = options.items.length > 10 ? 9 : 10
	const shown = Array.take(options.items, options.form === 'grid' ? grid : 6)
	return h.ul
		.class('ui-answer')
		.attr('data-form', options.form)
		.children(...Array.map(shown, item => answerItem(h, item)))
}
