import './system.css'

import {Array, Number, Option, pipe} from 'effect'

import type {Html} from 'effect/ui/html'

import type {Tone} from '#src/shared/tokens.ts'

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

// What an answer opens with: the one thing to know, large, what it is about, and what needs a look.
export function AnswerLead<M>(
	h: Html.H<M>,
	options: {readonly note: ToldOptions; readonly trouble?: Option.Option<ToldOptions>; readonly value: ToldOptions}
) {
	return h.header
		.class('ui-answer-lead')
		.children(
			h.h1.attr('data-tone', Option.getOrUndefined(options.value.tone)).children(options.value.text),
			h.p.children(
				Told(h, options.note),
				...Option.toArray(Option.map(options.trouble ?? Option.none(), trouble => Told(h, trouble)))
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
								...pipe(
									cell,
									Array.map(value => Moved(h, value)),
									Array.intersperse([h.span.key('to').children('–')]),
									Array.flatten
								)
							)
						)
					)
			)
		)
}
