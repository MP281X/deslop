import {Array, Function, Option, String} from 'effect'

import {NOT_FOUND, noneOf} from '@deslop/components/format'
import {Control, SheetKind} from '@deslop/components/model'
import type {SheetOptions} from '@deslop/components/model'
import {overlay} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {section} from '@deslop/components/native/pane'
import type {Content, Leaf} from '@deslop/components/native/pane'
import {rowList, rowsOf} from '@deslop/components/native/rows'
import {sidebarPage} from '@deslop/components/native/sidebar'
import {loadingView, unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import type {Theme} from '@deslop/components/native/theme'
import {formField} from '@deslop/components/native/writing-field'
import {paneProblem} from '@deslop/components/panes'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {shellProblem} from '@deslop/components/shell'
import {iphonePalettes} from '@deslop/components/tokens'

import type {ItemsScreen} from '#app'

import type {Item} from './contract.ts'
import {ADD_ITEM, SUBMIT, Shown, addToolbar, paneRead, shownDetail, staleLine} from './screen.ts'
import {SECTIONS} from './shared.ts'

const MARK = {kind: 'symbol', symbol: SECTIONS[0].symbol} as const

const itemRow = rowsOf((item: Item) => ({id: item.id, line: item.line, mark: MARK, title: item.title}))

// Every item, the one on show lit: beside the page on the open Duo, under its text everywhere else.
function everyItem(screen: ItemsScreen) {
	return {id: 'items', rows: Array.map(screen.list, item => itemRow(item, undefined))}
}

// The item on show: its name, its line or that the list may be out of date, and its text.
function itemPage(screen: ItemsScreen, theme: Theme, item: Item) {
	const stale = staleLine(screen)
	return rowList<never>({
		accent: iphonePalettes[theme.scheme].ink,
		key: 'item',
		lead: {
			line: Option.getOrElse(stale, () => item.line),
			lineTone: Option.isSome(stale) ? 'warning' : undefined,
			title: item.title
		},
		open: screen.chosen,
		place: item.id,
		refresh: screen.retry,
		sections: [
			{content: String.isEmpty(item.body) ? undefined : system.Text<never>().prop('text', item.body), id: 'body'},
			{...everyItem(screen), shown: 'narrow'}
		],
		selected: item.id,
		theme
	})
}

// An old list may miss the item a link names, or every item: it says so and offers Retry.
function orOutdated(screen: ItemsScreen, current: () => Leaf<never>) {
	return Option.match(staleLine(screen), {
		onNone: current,
		onSome: title => unavailable<never>(system, {retry: screen.retry, symbol: STATE_SYMBOLS.failed, title})
	})
}

// The items on the iPhone: one page for the item on show, the others a slide along the sidebar away under the account and Add, and beside it on the open Duo the list of them all.
export function Workspace(h: PhoneHost, screen: ItemsScreen) {
	return NativeTheme(h, theme =>
		Option.match(shellProblem(h, nativeComponents<never>(theme.scheme), screen), {
			onNone: () => {
				const accent = iphonePalettes[theme.scheme].ink
				const selected = Option.getOrUndefined(screen.id)
				const read = paneRead(screen)
				// The title field, its problem under it, and Add in its bar.
				const sheet = Option.map(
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
				return h.view
					.style(frame(theme))
					.children(
						sidebarPage<never>(h, system, {
							accent,
							account: screen.accountSignOut,
							beside: Array.isReadonlyArrayNonEmpty(screen.list)
								? () =>
										rowList<never>({
											accent,
											key: 'items',
											open: screen.chosen,
											sections: [everyItem(screen)],
											selected,
											theme
										})
								: undefined,
							breadth: 340,
							controls: addToolbar(screen),
							items: Array.map(screen.list, item => ({id: item.id, mark: MARK, title: item.title})),
							main: () =>
								Option.match(paneProblem(read), {
									onNone: () =>
										Shown.match(shownDetail(screen, read), {
											Item: found => itemPage(screen, theme, found.item),
											Missing: () => unavailable<never>(system, {symbol: STATE_SYMBOLS.missing, title: NOT_FOUND}),
											Nothing: () =>
												orOutdated(screen, () =>
													unavailable<never>(system, {symbol: SECTIONS[0].symbol, title: noneOf('items')})
												),
											Read: () => orOutdated(screen, () => loadingView<never>(system))
										}),
									onSome: problem =>
										unavailable<never>(system, {
											cause: problem.cause,
											retry: problem.retry ? screen.retry : undefined,
											symbol: STATE_SYMBOLS.failed,
											title: problem.title
										})
								}),
							open: screen.chosen,
							over:
								overlay(h, system, {sheet: Option.getOrUndefined(sheet)}) ??
								accountAlert<never>(system, screen.accountSignOut),
							selected,
							theme
						})
					)
			},
			onSome: Function.identity
		})
	)
}
