import {Option, Predicate, String} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {ExternalLink} from './detail.ts'
import {RowLink} from './menu.ts'

// A rail of one-tap filters over a list, such as a saves app's tags: one line that scrolls sideways under the thumb, each a `TagLink`, the one shown in the app's tint.
export function TagRail<M>(h: Html.H<M>, label: string) {
	return h.nav.class('ui-tag-rail').attrs({'aria-label': label})
}

// A tag that narrows a list to it, as its address says: in a rail, the one shown in the app's tint; in an open item, each in the tint's ink. A plain click opens it in place through `RowLink`'s open.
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

// An item read whole, such as a saved article, with nothing between its parts: its headline, one quiet line of where it is from and when, its tags, then its prose set large for reading.
export function Article<M>(h: Html.H<M>) {
	return h.article.class('ui-article')
}

// The head of an `Article`: its headline, its one line of facts and its tags, each a `TagLink`.
export function ArticleHead<M>(
	h: Html.H<M>,
	options: {
		// Where the line of facts leads, such as the post itself, which opens in a new tab.
		readonly href?: string | undefined
		readonly meta: string
		readonly tags?: View.Input<M> | undefined
		readonly title: string
	}
) {
	return h.header
		.key('head')
		.class('ui-article-head')
		.children(
			h.h2.children(options.title),
			!String.isEmpty(options.meta) &&
				h.p.children(
					Predicate.isUndefined(options.href)
						? options.meta
						: ExternalLink(h, {href: options.href}).children(options.meta)
				),
			Predicate.isNotUndefined(options.tags) && h.div.class('ui-article-tags').children(options.tags)
		)
}
