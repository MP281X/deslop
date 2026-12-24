import {Option} from 'effect'

import type {Html} from 'effect/ui/html'

import {RowLink} from './menu.ts'

// A rail of one-tap filters over a list, such as a saves app's tags: one line that scrolls sideways under the thumb, each a `TagLink`, the one shown in the app's tint.
export function TagRail<M>(h: Html.H<M>, label: string) {
	return h.nav.class('ui-tag-rail').attrs({'aria-label': label})
}

// A tag that narrows a list to it, as its address says, the one shown in the app's tint. A plain click opens it in place through `RowLink`'s open.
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
