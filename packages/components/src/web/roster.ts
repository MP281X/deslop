import './board.css'
import './roster.css'

import {Boolean, Function, Option} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import type {Absent} from '#src/shared/model.ts'

// A round picture, or the initial of whoever has none.
export function RosterAvatar<M>(
	h: Html.H<M>,
	options: {
		readonly content?: View.Input<M>
		readonly initial: string
		readonly size: number
		readonly url?: string | Absent
	}
) {
	return h.span
		.attr('aria-hidden', 'true')
		.class('design-roster-avatar')
		.style({'--size': `${options.size}px`})
		.children(
			options.content,
			Option.match(Option.fromUndefinedOr(options.url), {
				onNone: () =>
					Boolean.match(options.content === undefined, {
						onFalse: Function.constUndefined,
						onTrue: () => options.initial
					}),
				onSome: url => h.img.attrs({alt: '', referrerpolicy: 'no-referrer', src: url})
			})
		)
}
