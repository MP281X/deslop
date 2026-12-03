import {Array, Option} from 'effect'

import type {Components} from '@deslop/components/components'
import type {Absent, ListOptions, Selection, SheetOptions} from '@deslop/components/model'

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

export function addSheet<H, C, S>(host: H, screen: ItemsScreen, ui: Components<H, C, S>): SheetOptions<C> | Absent {
	if (screen.draft === undefined) return undefined
	return {
		actions: [
			ui.button(host, {disabled: screen.draft.pending, label: 'Cancel', press: screen.cancelAdd}),
			ui.button(host, {disabled: !screen.canSubmit, form: 'add-item', label: 'Add', press: screen.add})
		],
		body: [
			ui.form(host, 'add-item', screen.add, [
				ui.textField(host, {
					disabled: screen.draft.pending,
					input: screen.editTitle,
					label: 'Title',
					placeholder: 'Item title',
					value: screen.draft.title
				})
			]),
			...Array.map(Option.toArray(Option.fromUndefinedOr(screen.draft.problem)), problem =>
				ui.paragraph(host, problem, true)
			)
		],
		dismiss: screen.cancelAdd,
		label: 'Add item',
		open: true,
		pending: screen.draft.pending
	}
}
