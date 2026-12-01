import type {Components} from '@deslop/components/components'
import type {ListOptions, PaneRead} from '@deslop/components/model'
import {workspace} from '@deslop/components/shell'

import type {ItemsScreen} from '#app'

import {itemPane, listRows} from '#items/view.ts'

function listRead(screen: ItemsScreen) {
	if (screen.loading) return {state: 'loading'} satisfies PaneRead
	if (screen.listProblem === undefined) return {state: 'ready'} satisfies PaneRead
	return {...screen.listProblem, retry: screen.retry}
}

function detailPane<H, C, S>(host: H, screen: ItemsScreen, ui: Components<H, C, S>, read: PaneRead) {
	if (read.state === 'loading' || read.state === 'failed') return {state: read}
	if (screen.detail !== undefined) return itemPane(host, screen.detail, ui)
	if (screen.missing) {
		return {content: ui.notice(host, 'Item not found'), state: {state: 'ready'}} satisfies ListOptions<C>['detail']
	}
	return undefined
}

export function Workspace<H, C, S>(host: H, screen: ItemsScreen, ui: Components<H, C, S>) {
	const read = listRead(screen)
	return workspace(host, ui, screen, {
		detail: detailPane(host, screen, ui, read),
		list: {empty: ui.notice(host, 'No items'), rows: listRows(host, screen, ui), state: read, title: 'Items'}
	})
}
