import {Array, Function, Option} from 'effect'

import {NOT_FOUND, noneOf} from '@deslop/components/format'
import {Control, SheetKind} from '@deslop/components/model'
import type {SheetOptions} from '@deslop/components/model'
import {overlay} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {list, row, rowAction, section} from '@deslop/components/native/pane'
import type {Content} from '@deslop/components/native/pane'
import {sectionsOf, splitPane} from '@deslop/components/native/split'
import type {ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {formField} from '@deslop/components/native/writing-field'
import {READY} from '@deslop/components/panes'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {shellProblem} from '@deslop/components/shell'

import type {ItemsScreen} from '#app'

import {ADD_ITEM, SECTIONS, STALE, SUBMIT, Shown, addToolbar, paneRead, shownDetail, staleLine} from './screen.ts'

// A missing item, or none to open, as every pane's own state.
function missing(title: string) {
	return {
		content: () =>
			unavailable<never>(system, {symbol: title === NOT_FOUND ? STATE_SYMBOLS.missing : SECTIONS[0].symbol, title}),
		read: READY,
		title: ''
	} satisfies ColumnOptions<never>
}

// The items screen drawn for the iPhone: the items beside the one chosen, and Add's sheet over them.
export function Workspace(h: PhoneHost, screen: ItemsScreen) {
	return NativeTheme(h, theme => {
		const ui = nativeComponents<never>(theme.scheme)
		return Option.match(shellProblem(h, ui, screen), {
			onNone: () => {
				const read = paneRead(screen)
				const stale = staleLine(screen)
				return h.view.style(frame(theme)).children(
					splitPane<never>(h, system, {
						account: screen.accountSignOut,
						detail: Shown.match(shownDetail(screen, read), {
							Item: found => ({
								content: () =>
									list<never>(system, {
										key: `item:${found.item.id}`,
										rows: section<never>(
											system,
											'body',
											'',
											row<never>(system, theme, {id: 'body', name: found.item.body, wrap: true})
										)
									}),
								read: READY,
								subtitle: found.item.line,
								title: found.item.title
							}),
							Missing: () => missing(NOT_FOUND),
							Nothing: () => missing(noneOf('items')),
							Read: () => ({content: Function.constUndefined, read, title: ''})
						}),
						list: {
							content: () =>
								Array.isReadonlyArrayEmpty(screen.list) && Option.isNone(stale)
									? unavailable<never>(system, {symbol: SECTIONS[0].symbol, title: noneOf('items')})
									: list<never>(system, {
											key: 'items',
											rows: [
												...Option.toArray(
													// A section, not a row: a row carries a selection tag, and the list must not highlight the stale line.
													Option.map(stale, text =>
														section<never>(
															system,
															STALE,
															text,
															rowAction<never>(
																system,
																{disabled: false, label: 'Retry', symbol: 'arrow.clockwise'},
																el => screen.retry(el, 'buttonPress')
															)
														)
													)
												),
												...Array.map(screen.list, item =>
													row<never>(system, theme, {
														id: item.id,
														mark: LogoTile<never>(system, {scheme: theme.scheme, symbol: 'doc.text'}),
														name: item.title,
														subtitle: item.line
													})
												)
											],
											selection: {id: screen.selection.id, select: screen.chosen}
										}),
							read,
							title: 'template-app',
							toolbar: addToolbar(screen)
						},
						presentation:
							overlay(h, system, {
								// Add's sheet: the title field, its problem under it, and Add in its bar.
								sheet: Option.getOrUndefined(
									Option.map(
										screen.draft,
										draft =>
											({
												body: system
													.Group<never>()
													.children(
														formField(h, system, {
															autoFocus: true,
															disabled: draft.pending,
															input: screen.editTitle,
															key: 'title',
															label: 'Title',
															placeholder: 'Item title',
															value: draft.title
														}),
														...Option.toArray(
															Option.map(draft.problem, problem =>
																section<never>(system, 'problem', '', system.Text<never>().prop('text', problem))
															)
														)
													),
												dismiss: screen.cancelAdd,
												kind: SheetKind.cases.Form.make({
													pending: draft.pending,
													toolbar: {
														actions: [
															Control.cases.Command.make({
																disabled: !screen.canSubmit,
																id: SUBMIT,
																label: 'Add',
																symbol: Option.some('checkmark')
															})
														],
														choose: screen.choose
													}
												}),
												label: ADD_ITEM,
												open: true
											}) satisfies SheetOptions<Content<never>>
									)
								)
							}) ?? accountAlert<never>(system, screen.accountSignOut),
						retry: screen.retry,
						sections: sectionsOf(SECTIONS, {choose: screen.choose, selected: 'items'})
					})
				)
			},
			onSome: Function.identity
		})
	})
}
