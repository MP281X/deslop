import './search.css'

import type {Html} from '@effect/ui/html'

import {String} from 'effect'

import type {SearchOptions} from '#src/shared/search.ts'

export function Search<M>(h: Html.H<M>, options: SearchOptions) {
	return h.div
		.key('search')
		.class('design-search')
		.children(
			h.span.class('design-search-icon').attr('aria-hidden', 'true'),
			options
				.input(h.input, 'input')
				.attrs({
					'aria-label': options.label,
					autocapitalize: 'none',
					autocomplete: 'off',
					enterkeyhint: 'search',
					placeholder: options.label,
					spellcheck: 'false',
					type: 'search'
				})
				.value(options.value),
			String.isNonEmpty(options.value) &&
				options.clear(h.button, 'click').attrs({'aria-label': 'Clear search', type: 'button'}).children('×')
		)
}
