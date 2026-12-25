import {Option} from 'effect'

import type {Html} from 'effect/ui/html'

import {RowLink} from './menu.ts'

// What narrows a page, such as how far back it looks: one control in its bar, a `TagLink` for each choice.
export function TagRail<M>(h: Html.H<M>, label: string) {
	return h.nav.class('ui-tag-rail').attrs({'aria-label': label})
}

// One choice, as its address says, the one shown filled in the app's accent. A plain click opens it in place through `RowLink`'s open.
export function TagLink<M>(
	h: Html.H<M>,
	options: {readonly current?: boolean | undefined; readonly href: string; readonly label: string}
) {
	return RowLink(h, Option.some(options.href))
		.class('ui-tag')
		.attr('aria-current', options.current === true ? 'true' : undefined)
		.children(options.label)
}
