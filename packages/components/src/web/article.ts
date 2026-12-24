import {Option} from 'effect'

import type {Html} from 'effect/ui/html'

import {RowLink} from './menu.ts'

// What narrows a page, such as how far back it looks: one control in its bar, a `TagLink` for each choice.
export function TagRail<M>(h: Html.H<M>, label: string) {
	return h.nav.class('ui-tag-rail').attrs({'aria-label': label})
}

// One choice, as its address says, the one shown filled in ink. A plain click opens it in place through `RowLink`'s open.
export function TagLink<M>(
	h: Html.H<M>,
	options: {
		readonly current?: boolean | undefined
		readonly href: string
		readonly label: string
		readonly spoken?: string
	}
) {
	return RowLink(h, Option.some(options.href))
		.class('ui-tag')
		.attrs({'aria-current': options.current === true ? 'true' : undefined, 'aria-label': options.spoken})
		.children(options.label)
}
