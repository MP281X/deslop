import {Option, Predicate} from 'effect'

import type {Html} from 'effect/ui/html'

import {Icon} from './icon.ts'
import {RowLink} from './menu.ts'

import type {SymbolName} from '#src/shared/model.ts'

// What narrows a page, such as how far back it looks: one control in its bar, a `TagLink` for each choice.
export function TagRail<M>(h: Html.H<M>, label: string) {
	return h.nav.class('ui-tag-rail').attrs({'aria-label': label})
}

// One choice, as its address says, the one shown filled in the app's accent. With a symbol it is drawn as that alone, its words said on hover and by a screen reader. A plain click opens it in place through `RowLink`'s open.
export function TagLink<M>(
	h: Html.H<M>,
	options: {
		readonly current?: boolean | undefined
		readonly href: string
		readonly label: string
		readonly symbol?: SymbolName | undefined
	}
) {
	return RowLink(h, Option.some(options.href))
		.class('ui-tag')
		.attrs({
			'aria-current': options.current === true ? 'true' : undefined,
			'aria-label': Predicate.isUndefined(options.symbol) ? undefined : options.label,
			title: Predicate.isUndefined(options.symbol) ? undefined : options.label
		})
		.children(Predicate.isUndefined(options.symbol) ? options.label : Icon(h, options.symbol))
}
