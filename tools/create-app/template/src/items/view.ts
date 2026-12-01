import {Array} from 'effect'

import type {Components} from '@deslop/components/components'
import type {ListOptions, Selection} from '@deslop/components/model'

import type {ItemsScreen} from '#app'

import type {Item} from './contract.ts'

export function listRows<H, C, S>(host: H, screen: ItemsScreen, ui: Components<H, C, S>) {
	if (Array.isReadonlyArrayEmpty(screen.list)) return undefined
	return (active: Selection['id']) =>
		Array.map(screen.list, item => ui.row(host, {active: item.id === active, item, select: screen.selection.select}))
}

export function itemPane<H, C, S>(host: H, item: Item, ui: Components<H, C, S>) {
	return {
		content: ui.paragraph(host, item.body),
		heading: {subtitle: item.line, title: item.title},
		state: {state: 'ready'}
	} satisfies ListOptions<C>['detail']
}
