import {Array, Boolean, Function} from 'effect'

import type {Html} from 'effect/ui/html'

import type {ToolbarOptions} from '@deslop/components/model'

import type {StashScreen} from '#app'

import {sourceItem, sourcePicks} from '#listing/screen.ts'

export function sourcePicker<M>(h: Html.H<M>, screen: StashScreen) {
	return h.div.class('design-directory-filters').children(
		h.div
			.class('design-article-tags design-article-queue-tags')
			.attr('aria-label', 'Filter by source')
			.children(
				Array.map(sourcePicks(screen), item =>
					screen.choose(
						h.button
							.key(item.id)
							.attrs({'aria-pressed': `${item.checked === true}`, type: 'button'})
							.children(
								Boolean.match(item.id === 'source-all', {onFalse: () => item.label, onTrue: Function.constant('All')})
							),
						'click',
						() => item.id
					)
				)
			),
		screen.filter(h.select.attr('aria-label', 'Tags'), 'change').children(
			h.option
				.attrs({
					selected: Boolean.match(screen.tag === undefined, {
						onFalse: Function.constUndefined,
						onTrue: Function.constant('')
					}),
					value: ''
				})
				.children('Tags'),
			Array.map(screen.tags, entry =>
				h.option
					.key(entry.tag)
					.attrs({
						selected: Boolean.match(screen.tag === entry.tag, {
							onFalse: Function.constUndefined,
							onTrue: Function.constant('')
						}),
						value: entry.tag
					})
					.children(entry.tag)
			)
		)
	)
}

export function queueToolbar(screen: StashScreen): ToolbarOptions {
	return {
		actions: Array.flatMap(screen.queueActions, action => {
			if (action.id !== 'queue-options') {
				if (screen.composing) return []
				return [{...action, palette: action.id === 'compose' || (action.id === 'paste' && screen.clipboardReady)}]
			}
			const menu = Array.filter(action.menu ?? [], item => !sourceItem(item))
			if (Array.isReadonlyArrayEmpty(menu)) return []
			return [{...action, menu, palette: false}]
		}),
		choose: screen.choose
	}
}
