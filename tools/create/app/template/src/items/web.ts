import {Array, Function, Option, pipe} from 'effect'

import type {Html} from 'effect/ui/html'

import type {PaneRead, Selection} from '@deslop/components/model'
import {workspace} from '@deslop/components/shell'
import type {webComponents} from '@deslop/components/web/components'

import type {ItemsScreen} from '#app'

import {Shown, addSheet, addToolbar, itemHeading, paneRead, problemsOf, shownDetail, titleField} from './screen.ts'

// The items screen drawn for the web: its sheet keeps Cancel and Add as buttons.
export function Workspace(host: Html.H<never>, screen: ItemsScreen, ui: ReturnType<typeof webComponents<never>>) {
	const read = paneRead(screen)
	return workspace(host, ui, screen, {
		detail: Shown.match(shownDetail(screen, read), {
			Item: shown => ({
				content: ui.paragraph(host, shown.item.body),
				heading: itemHeading(shown.item),
				state: {state: 'ready'} satisfies PaneRead
			}),
			Missing: () => ({content: ui.notice(host, 'Item not found'), state: {state: 'ready'} satisfies PaneRead}),
			Nothing: Function.constUndefined,
			Read: () => ({state: read})
		}),
		list: {
			empty: ui.notice(host, 'No items'),
			rows: pipe(
				screen.list,
				Option.liftPredicate(Array.isReadonlyArrayNonEmpty),
				Option.map(
					items => (active: Selection['id']) =>
						Array.map(items, item => ui.row(host, {active: item.id === active, item, select: screen.selection.select}))
				),
				Option.getOrUndefined
			),
			state: read,
			title: 'Items',
			toolbar: addToolbar(screen)
		},
		sheet: Option.getOrUndefined(
			Option.map(Option.fromUndefinedOr(screen.draft), draft => ({
				...addSheet(screen, draft),
				actions: [
					ui.button(host, {disabled: draft.pending, label: 'Cancel', press: screen.cancelAdd}),
					ui.button(host, {disabled: !screen.canSubmit, form: 'add-item', label: 'Add', press: screen.add})
				],
				body: [
					ui.form(host, 'add-item', screen.add, [ui.textField(host, titleField(screen, draft))]),
					...Array.map(problemsOf(draft), problem => ui.paragraph(host, problem, true))
				]
			}))
		)
	})
}
