import {Boolean, Option} from 'effect'

import type {Components} from '@deslop/components/components'
import type {ListOptions, PaneRead} from '@deslop/components/model'
import {workspace} from '@deslop/components/shell'

import type {ItemsScreen} from '#app'

import {addSheet, itemPane, listRows} from '#items/view.ts'

export function Workspace<H, C, S>(host: H, screen: ItemsScreen, ui: Components<H, C, S>) {
	const read = Boolean.match(screen.loading, {
		onFalse: () => {
			if (screen.listProblem === undefined) return {state: 'ready'} satisfies PaneRead
			return {...screen.listProblem, retry: screen.retry} satisfies PaneRead
		},
		onTrue: () => ({state: 'loading'}) satisfies PaneRead
	})
	return workspace(host, ui, screen, {
		detail: Boolean.match(read.state === 'loading' || read.state === 'failed', {
			onFalse: () =>
				Option.match(Option.fromUndefinedOr(screen.detail), {
					onNone: () => {
						if (!screen.missing) return undefined
						return {
							content: ui.notice(host, 'Item not found'),
							state: {state: 'ready'}
						} satisfies ListOptions<C>['detail']
					},
					onSome: item => itemPane(host, item, ui)
				}),
			onTrue: () => ({state: read})
		}),
		list: {
			empty: ui.notice(host, 'No items'),
			rows: listRows(host, screen, ui),
			state: read,
			title: 'Items',
			toolbar: {
				actions: [{disabled: !screen.canAdd, id: 'add', label: 'Add item', symbol: 'plus'}],
				choose: screen.openAdd
			}
		},
		sheet: addSheet(host, screen, ui)
	})
}
