import type {Native} from '@effect/ui-native'

import {Array, Function, Option, pipe} from 'effect'

import type {PaneRead, Selection} from '@deslop/components/model'
import type {nativeComponents} from '@deslop/components/native/components'
import {workspace} from '@deslop/components/shell'

import type {ItemsScreen} from '#app'

import {Shown, addSheet, addToolbar, itemHeading, paneRead, shownDetail, titleField} from './screen.ts'

// The items screen drawn for the iPhone: its sheet closes from the rail, so Add is the only button.
export function Workspace(host: Native.H<never>, screen: ItemsScreen, ui: ReturnType<typeof nativeComponents<never>>) {
	const read = paneRead(screen)
	return workspace(
		host,
		ui,
		screen,
		{
			detail: Shown.match(shownDetail(screen, read), {
				Item: shown => ({
					content: ui.paragraph(host, shown.item.body, false),
					heading: itemHeading(shown.item),
					state: {state: 'ready'} satisfies PaneRead
				}),
				Missing: () => ({
					content: ui.notice(host, 'Item not found', Option.none()),
					state: {state: 'ready'} satisfies PaneRead
				}),
				Nothing: Function.constUndefined,
				Read: () => ({state: read})
			}),
			list: {
				empty: ui.notice(host, 'No items', Option.none()),
				rows: pipe(
					screen.list,
					Option.liftPredicate(Array.isReadonlyArrayNonEmpty),
					Option.map(
						items => (active: Selection['id']) =>
							Array.map(items, item =>
								ui.row(host, {active: Option.contains(active, item.id), item, select: screen.selection.select})
							)
					),
					Option.getOrUndefined
				),
				state: read,
				title: 'Items',
				toolbar: addToolbar(screen)
			},
			sheet: Option.getOrUndefined(
				Option.map(screen.draft, draft => ({
					...addSheet(screen, draft),
					actions: ui.button(host, {disabled: !screen.canSubmit, form: 'add-item', label: 'Add', press: screen.add}),
					body: [
						ui.form(host, 'add-item', screen.add, [ui.textField(host, titleField(screen, draft))]),
						...Array.map(Option.toArray(draft.problem), problem => ui.paragraph(host, problem, true))
					]
				}))
			)
		},
		Option.none()
	)
}
