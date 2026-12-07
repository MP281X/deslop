import {Array, Function, Option} from 'effect'

import {overlay, updateBar} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {system} from '@deslop/components/native/grouped'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {READY, list, row, section, splitPane} from '@deslop/components/native/pane'
import type {ColumnOptions, PaneRead} from '@deslop/components/native/pane'
import {NATIVE_STYLES, NativeTheme} from '@deslop/components/native/theme'
import {accountNotice, shellProblem} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'

import type {ItemsScreen} from '#app'

import {Shown, addSheet, addToolbar, paneRead, shownDetail, titleField} from './screen.ts'

function unavailable(title: string) {
	return {
		content: () => system.Unavailable<never>().prop('title', title).prop('systemImage', 'tray'),
		read: READY,
		title: ''
	} satisfies ColumnOptions<never>
}

// The items screen drawn for the iPhone: the items beside the one chosen, and Add's sheet over them.
export function Workspace(h: PhoneHost, screen: ItemsScreen) {
	return NativeTheme(h, scheme => {
		const ui = nativeComponents<never>({hue: hues.deploy, scheme, system})
		const shown = paneRead(screen)
		// Until the items are read there is nothing to list; a failed read says so, and reopens by itself.
		const read: PaneRead = {
			loading: shown.state === 'loading',
			problem: shown.state === 'failed' ? Option.some(shown.text) : Option.none(),
			retry: true
		}
		// Add's sheet: the title, and Add in its bar.
		const sheet = Option.getOrUndefined(
			Option.map(screen.draft, draft => ({
				...addSheet(screen, draft),
				actions: ui.button(h, {disabled: !screen.canSubmit, form: 'add-item', label: 'Add', press: screen.add}),
				body: [
					ui.form(h, 'add-item', screen.add, [ui.textField(h, titleField(screen, draft))]),
					...Array.map(Option.toArray(draft.problem), problem => ui.paragraph(h, problem, true))
				]
			}))
		)
		return Option.getOrElse(shellProblem(h, ui, screen, Option.none()), () =>
			h.view
				.style(NATIVE_STYLES[scheme].frame)
				.children(
					splitPane<never>(h, system, {
						detail: Shown.match(shownDetail(screen, shown), {
							Item: found => ({
								content: () =>
									list<never>(system, {
										key: `item:${found.item.id}`,
										rows: section<never>(system, 'body', '', system.Text<never>().prop('text', found.item.body))
									}),
								read: READY,
								subtitle: found.item.line,
								title: found.item.title
							}),
							Missing: () => unavailable('Not Found'),
							Nothing: () => unavailable('No Items'),
							Read: () => ({content: Function.constUndefined, read, title: ''})
						}),
						list: {
							content: () =>
								Array.isReadonlyArrayEmpty(screen.list)
									? system.Unavailable<never>().prop('title', 'No Items').prop('systemImage', 'tray')
									: list<never>(system, {
											key: 'items',
											rows: Array.map(screen.list, item => row<never>(system, {id: item.id, name: item.title})),
											selection: {id: screen.selection.id, select: screen.chosen}
										}),
							read,
							title: 'Items',
							toolbar: addToolbar(screen)
						},
						retry: screen.retry
					}),
					overlay(h, system, {
						sheet: Option.getOrUndefined(Option.map(screen.draft, draft => addItem(h, ui, screen, draft)))
					}),
					...Option.toArray(accountNotice(h, ui, screen.accountSignOut.problem)),
					updateBar(h, system)
				)
		)
	})
}
