import './person.css'

import {Option} from 'effect'

import type {Html} from 'effect/ui/html'

// Whose page it is: their picture (or initial), name and a line under it, on a ruled band of an overview.
export function PersonBand<M>(
	h: Html.H<M>,
	options: {readonly initial: string; readonly line: string; readonly name: string; readonly url?: string}
) {
	return h.section
		.key('person')
		.class('design-person')
		.children(
			Option.match(Option.fromUndefinedOr(options.url), {
				onNone: () => h.span.attr('aria-hidden', 'true').children(options.initial),
				onSome: url => h.img.attrs({alt: '', referrerpolicy: 'no-referrer', src: url})
			}),
			h.div.children(h.b.children(options.name), h.span.children(options.line))
		)
}
