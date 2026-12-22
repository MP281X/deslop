import './system.css'

import {Array, Number, Option, Predicate, pipe} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import type {TextTone, Tone} from '#src/shared/tokens.ts'

// Words in their state's ink, or the text colour's while nothing is wrong.
export type ToldOptions = {readonly text: string; readonly tone: Option.Option<Tone>}

// A value that can move while it is watched: as it stands, and the one it replaced struck beside it.
export type MovedOptions = {
	readonly tone: Option.Option<Tone>
	readonly value: string
	readonly was: Option.Option<string>
}

export function Told<M>(h: Html.H<M>, options: ToldOptions) {
	return h.span.attr('data-tone', Option.getOrUndefined(options.tone)).children(options.text)
}

// The struck value says it was the booked one, since a line through it is not read out.
export function Moved<M>(h: Html.H<M>, options: MovedOptions) {
	return [
		h.span.key('value').attr('data-tone', Option.getOrUndefined(options.tone)).children(options.value),
		...Option.toArray(
			Option.map(options.was, was => h.s.key('was').children(h.span.class('ui-hidden').children('was '), was))
		)
	]
}

// A page that answers one question: its lead, then what the answer rests on, one under the other.
export function Answer<M>(h: Html.H<M>) {
	return h.div.class('ui-answer')
}

// What an answer opens with: the one thing to know, large, what it is about, and what needs a look. `named` is an open item's: its name with its state beside it on one line, as `Trips  Restarted 4 times this hour`, and at the end where it leads, such as its address.
export function AnswerLead<M>(
	h: Html.H<M>,
	options: {
		readonly end?: View.Input<M>
		readonly named?: boolean | undefined
		readonly note: ToldOptions
		readonly trouble?: Option.Option<ToldOptions>
		readonly value: ToldOptions
	}
) {
	return h.header
		.class('ui-answer-lead')
		.attr('data-named', options.named === true ? '' : undefined)
		.children(
			h.h1.attr('data-tone', Option.getOrUndefined(options.value.tone)).children(options.value.text),
			h.p.children(
				Told(h, options.note),
				...Option.toArray(Option.map(options.trouble ?? Option.none(), trouble => Told(h, trouble)))
			),
			Predicate.isNotUndefined(options.end) && h.div.children(options.end)
		)
}

export type AnswerRowOptions<M> = {
	readonly end?: View.Input<M>
	readonly key: string
	readonly lead?: View.Input<M>
	readonly line?: string | undefined
	readonly note?: string | undefined
	readonly title: string
	// What its line reports, such as a read that failed.
	readonly tone?: TextTone | undefined
}

// The things an answer names, a line each: its picture, person or mark, its name with a quiet word after it, what is under it, and at the end its figure or what to press, such as Deny and Allow.
export function AnswerRows<M>(h: Html.H<M>, rows: readonly AnswerRowOptions<M>[]) {
	return h.ul
		.class('ui-answer-rows')
		.children(
			Array.map(rows, row =>
				h.li
					.key(row.key)
					.children(
						row.lead,
						h.div
							.class('ui-answer-row')
							.children(
								h.span.children(row.title, Predicate.isNotUndefined(row.note) && h.small.children(row.note)),
								Predicate.isNotUndefined(row.line) && h.span.attr('data-tone', row.tone).children(row.line)
							),
						Predicate.isNotUndefined(row.end) && h.div.class('ui-answer-end').children(row.end)
					)
			)
		)
}

// Covers an answer names side by side, such as new chapters, each over its number or name.
export function AnswerTiles<M>(
	h: Html.H<M>,
	tiles: readonly {readonly alt: string; readonly key: string; readonly label: string; readonly src: string}[]
) {
	return h.ul.class('ui-answer-tiles').children(
		Array.map(tiles, tile =>
			h.li
				.key(tile.key)
				.attr('aria-label', tile.alt)
				.children(
					// A cover that does not load leaves its quiet tile: with words of its own, the browser would draw them and its broken mark.
					h.img.attrs({alt: '', decoding: 'async', referrerpolicy: 'no-referrer', src: tile.src}),
					h.span.children(tile.label)
				)
		)
	)
}

// The parts of an answer as plain lines, each value in its own column, as a chat reads them; a cell of two values is a span between them.
export function AnswerLines<M>(
	h: Html.H<M>,
	lines: readonly {
		readonly cells: readonly (readonly MovedOptions[])[]
		readonly key: string
		readonly label: string
		readonly title: string
	}[]
) {
	return h.ul
		.class('ui-answer-lines')
		.style({
			'--columns': `${Array.reduce(lines, 1, (most, line) => Number.max(most, Number.increment(line.cells.length)))}`
		})
		.children(
			Array.map(lines, line =>
				h.li
					.key(line.key)
					.attr('aria-label', line.label)
					.children(
						h.b.children(line.title),
						...Array.map(line.cells, cell =>
							h.span.children(
								pipe(
									cell,
									Array.map(value => h.span.children(Moved(h, value))),
									Array.intersperse(h.span.children('–'))
								)
							)
						)
					)
			)
		)
}
