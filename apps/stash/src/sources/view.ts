import type {Html} from '@effect/ui/html'

import {Array, Boolean, Function, Predicate, String} from 'effect'

import type {ToolbarOptions} from '@deslop/components/model'
import {webStyle, workbenchStyles} from '@deslop/components/web'

import type {StashScreen} from '#app'

export function sourcePicker<M>(h: Html.H<M>, screen: StashScreen) {
	return h.div.class('design-source-filter').children(
		h.h2.children('Sources'),
		Array.flatMap(screen.queueActions, action => {
			const sources = Array.filter(action.menu ?? [], item => String.startsWith('source-')(item.id))
			if (Array.isReadonlyArrayEmpty(sources)) return []
			return [
				screen
					.choose(h.select, 'change', event => {
						if (Predicate.hasProperty(event, 'value') && Predicate.isString(event.value)) return event.value
						return undefined
					})
					.attr('aria-label', 'Source')
					.style(webStyle(workbenchStyles.control))
					.children(
						Array.map(sources, item =>
							h.option
								.key(item.id)
								.attr('value', item.id)
								.attr(
									'selected',
									Boolean.match(item.checked === true, {
										onFalse: Function.constUndefined,
										onTrue: Function.constant('')
									})
								)
								.children(item.label)
						)
					)
			]
		}),
		Array.flatMap(screen.queueActions, action =>
			Array.flatMap(action.menu ?? [], item => {
				if (item.id !== 'sign-out') return []
				return [
					screen
						.choose(h.button, 'click', () => item.id)
						.attr('type', 'button')
						.disabled(item.disabled === true)
						.children(item.label)
				]
			})
		)
	)
}

export function queueToolbar(toolbar: ToolbarOptions) {
	return {
		...toolbar,
		actions: Array.flatMap(toolbar.actions, action => {
			if (action.id !== 'queue-options') return [action]
			const menu = Array.filter(action.menu ?? [], item => !String.startsWith('source-')(item.id))
			if (Array.isReadonlyArrayEmpty(menu)) return []
			return [{...action, menu}]
		})
	}
}
