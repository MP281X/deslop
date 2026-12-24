import './system.css'

import {Array, Number, Option, pipe} from 'effect'

import type {Html} from 'effect/ui/html'

import {rowParts} from './row.ts'
import type {RowOptions} from './row.ts'

import type {Tone} from '#src/shared/tokens.ts'

// Words in their state's ink, or the text colour's while nothing is wrong.
export type ToldOptions = {readonly text: string; readonly tone: Option.Option<Tone>}

export function Told<M>(h: Html.H<M>, options: ToldOptions) {
	return h.span.attr('data-tone', Option.getOrUndefined(options.tone)).children(options.text)
}

// What an answer opens with: the one thing to know, large, what it is about, and what needs a look. `named` is an open item's: its name with its state beside it on one line, as `Trips  Restarted 4 times this hour`.
export function AnswerLead<M>(
	h: Html.H<M>,
	options: {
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
			)
		)
}

// The things an answer names, a line each: its picture, person or mark, its name with a quiet word after it, what is under it, and at the end its figure or what to press, such as Deny and Allow.
export function AnswerRows<M>(h: Html.H<M>, rows: readonly (RowOptions<M> & {readonly key: string})[]) {
	return h.ul.class('ui-rows').children(
		Array.map(rows, row =>
			h.li
				.key(row.key)
				.class('ui-row')
				.children(...rowParts(h, row))
		)
	)
}

// The parts of an answer as plain lines, each value in its own column, as a chat reads them; a cell of two values is a span between them.
export function AnswerLines<M>(
	h: Html.H<M>,
	lines: readonly {
		readonly cells: readonly (readonly ToldOptions[])[]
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
									Array.map(value => Told(h, value)),
									Array.intersperse(h.span.children('–'))
								)
							)
						)
					)
			)
		)
}
