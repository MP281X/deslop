import './search.css'

import {Function, String} from 'effect'

import {Mount} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {watch} from './layout.ts'

import type {SearchOptions} from '#src/shared/search.ts'

// The clear button leaves with the text, so the field takes its focus.
const KeepSearchFocus = Mount.makeStream('KeepDesignSearchFocus', {args: {}}, (node: HTMLElement) =>
	watch<never>(() => {
		function clear(event: MouseEvent) {
			if (event.target instanceof Element && event.target.closest('button') !== null) {
				node.querySelector('input')?.focus({preventScroll: true})
			}
		}
		node.addEventListener('click', clear)
		return () => node.removeEventListener('click', clear)
	})
)

export function Search<M>(h: Html.H<M>, options: SearchOptions) {
	// Searching happens as the user types, so pressing Enter submits nothing further.
	return h.form
		.key('search')
		.class('design-search')
		.attr('role', 'search')
		.on('submit', Function.constUndefined, {preventDefault: 'always'})
		.onMount(KeepSearchFocus({}))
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
