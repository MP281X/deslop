import './system.css'

import {Array, Option, Predicate, String} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Icon} from './icon.ts'
import {rowParts} from './row.ts'
import type {RowOptions} from './row.ts'

import type {Tone} from '#src/shared/tokens.ts'

// Words in their state's ink, or the text colour's while nothing is wrong.
export type ToldOptions = {readonly text: string; readonly tone: Option.Option<Tone>}

export function Told<M>(h: Html.H<M>, options: ToldOptions) {
	return h.span.attr('data-tone', Option.getOrUndefined(options.tone)).children(options.text)
}

export type AnswerCardOptions<M> = {
	// What opens in place when the line is tapped; omit when there is nothing further to show, such as "No trips".
	readonly body?: View.Input<M> | undefined
	// Quiet context beside the headline on the one line, such as "4× its usual" or "FR 9737 · 10:21".
	readonly detail?: string | undefined
	// The short answer on the one line, such as "All 8 fine", "No trips" or "Stash".
	readonly headline: string
	// Leading icons or thumbnails, drawn inline at 16 px.
	readonly marks: readonly View.Input<M>[]
	// Only trouble has colour; omit when fine or empty.
	readonly tone?: Tone | undefined
}

// One grey line in a chat: leading icons and a short answer, with colour only for trouble. When `body` is given, tapping the line opens it in place and tapping again closes it.
export function AnswerCard<M>(h: Html.H<M>, options: AnswerCardOptions<M>) {
	const marks =
		Array.isReadonlyArrayNonEmpty(options.marks) &&
		h.span
			.class('ui-answer-marks')
			.attr('aria-hidden', 'true')
			.children(...options.marks)
	const text = h.span
		.class('ui-answer-text')
		.children(
			h.span.class('ui-answer-headline').attr('data-tone', options.tone).children(options.headline),
			Predicate.isNotUndefined(options.detail) &&
				!String.isEmpty(options.detail) &&
				h.span.class('ui-answer-detail').children(options.detail)
		)
	if (Predicate.isUndefined(options.body)) {
		return h.div.class('ui-answer-card').children(h.div.class('ui-answer-line').children(marks, text))
	}
	return h.details
		.class('ui-answer-card')
		.children(
			h.summary.class('ui-answer-line').children(marks, text, Icon(h, 'chevron.down', 12)),
			h.div.class('ui-answer-body').children(options.body)
		)
}

export type AnswerRowOptions<M> = RowOptions<M> & {
	readonly key: string
	// Read aloud in its place, where colours or signs carry some of it.
	readonly label?: string | undefined
}

// The things an answer names, a line each: its picture, person or mark, its name with a quiet word after it, what is under it, and at the end its figure.
export function AnswerRows<M>(h: Html.H<M>, rows: readonly AnswerRowOptions<M>[]) {
	return h.ul.class('ui-rows').children(
		Array.map(rows, row =>
			h.li
				.key(row.key)
				.class('ui-row')
				.attr('aria-label', row.label)
				.children(...rowParts(h, row))
		)
	)
}
