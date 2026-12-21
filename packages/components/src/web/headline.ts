import {Array, Option, Predicate} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import type {Tone} from '#src/shared/tokens.ts'

// A figure with what it replaced after it, as `P6 was P4`, in its state's ink.
export type HeadlineFactOptions = {
	readonly key: string
	readonly label: string
	readonly tone?: Tone | undefined
	readonly value: string
	readonly was?: string | undefined
}

// Words in their state's ink, such as a countdown or how late a train runs.
export type HeadlineTextOptions = {readonly text: string; readonly tone?: Tone | undefined}

// The focal figure, what it replaced and how far it moved.
export type HeadlineFigureOptions = {
	readonly delta?: HeadlineTextOptions | undefined
	readonly tone?: Tone | undefined
	readonly value: string
	readonly was?: string | undefined
}

export type HeadlineOptions<M> = {
	// What follows, such as a journey's strip.
	readonly after?: View.Input<M> | undefined
	// Figures under it side by side, each without a label: its name is for the screen reader alone.
	readonly facts: readonly HeadlineFactOptions[]
	readonly figure: HeadlineFigureOptions
	// What a screen reader hears for the whole, as one sentence.
	readonly label: string
	readonly lead?: View.Input<M> | undefined
	readonly note?: string | undefined
	readonly title: string
	// The figure the context line ends on, such as a countdown.
	readonly trailing?: HeadlineTextOptions | undefined
}

// A page's one focal answer, as a departure board prints it: a context line, the figure itself large beside what it replaced struck and how far it moved, a quiet line, then its figures side by side without labels. Nothing in it carries a label; colour is only state's.
export function Headline<M>(h: Html.H<M>, key: string, options: HeadlineOptions<M>) {
	return h.section
		.key(key)
		.class('ui-headline')
		.attr('aria-label', options.label)
		.children(
			h.div
				.class('ui-headline-context')
				.children(
					options.lead,
					h.strong.children(options.title),
					...Option.toArray(
						Option.map(Option.fromUndefinedOr(options.trailing), trailing =>
							h.span.attr('data-tone', trailing.tone).children(trailing.text)
						)
					)
				),
			h.p
				.class('ui-headline-figure')
				.children(
					h.b.attr('data-tone', options.figure.tone).children(options.figure.value),
					Predicate.isNotUndefined(options.figure.was) &&
						h.s.children(h.span.class('ui-hidden').children('was '), options.figure.was),
					...Option.toArray(
						Option.map(Option.fromUndefinedOr(options.figure.delta), delta =>
							h.span.attr('data-tone', delta.tone).children(delta.text)
						)
					)
				),
			Predicate.isNotUndefined(options.note) && h.p.class('ui-headline-note').children(options.note),
			Array.isReadonlyArrayNonEmpty(options.facts) &&
				h.dl
					.class('ui-headline-facts')
					.children(
						Array.map(options.facts, fact =>
							h.div
								.key(fact.key)
								.children(
									h.dt.class('ui-hidden').children(fact.label),
									h.dd.children(
										h.b.attr('data-tone', fact.tone).children(fact.value),
										Predicate.isNotUndefined(fact.was) &&
											h.span.attr('data-tone', fact.tone).children(`was ${fact.was}`)
									)
								)
						)
					),
			options.after
		)
}
