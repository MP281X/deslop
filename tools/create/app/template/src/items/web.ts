import {Array, Function, Option, Predicate} from 'effect'

import {NOT_FOUND, noneOf} from '@deslop/components/format'
import {READY} from '@deslop/components/panes'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {shellProblem} from '@deslop/components/shell'
import {Answer, AnswerLead} from '@deslop/components/web/answer'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import {Button, Field, Form, Input, Toolbar} from '@deslop/components/web/controls'
import {Prose} from '@deslop/components/web/detail'
import {Dialog, Empty, Notice} from '@deslop/components/web/feedback'
import type {DialogOptions} from '@deslop/components/web/feedback'
import {List} from '@deslop/components/web/list'
import type {ListColumnOptions} from '@deslop/components/web/list'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Screen, Shell} from '@deslop/components/web/shell'
import type {PaneOptions} from '@deslop/components/web/shell'
import {Mark} from '@deslop/components/web/status'
import {Cell, Meta, RowTarget, TableRow, Text} from '@deslop/components/web/table'

import type {ItemsScreen} from '#app'
import {AppRoute} from '#reads'

import {ADD_ITEM, SECTIONS, Shown, addToolbar, paneRead, shownDetail, staleLine} from './screen.ts'

const ADD_FORM = 'add-item'
const TITLE_FIELD = 'add-item-title'

const NAME = {label: 'Item', width: 'minmax(0, 1fr)'} satisfies ListColumnOptions

// A detail with nothing to show says why in its place.
// An item that is gone, or none to open, is a quiet state rather than a failure.
function unavailable(h: WebHost, title: string) {
	return {
		content: () => Empty(h, {symbol: title === NOT_FOUND ? STATE_SYMBOLS.missing : SECTIONS[0].symbol, title}),
		read: READY,
		title: ''
	} satisfies PaneOptions<never>
}

// The items as rows, or the list's quiet empty state; without the screen the rows only read, as the MCP view draws them.
export function itemsList(h: WebHost, list: ItemsScreen['list'], options: {readonly screen?: ItemsScreen} = {}) {
	const screen = options.screen
	if (Array.isReadonlyArrayEmpty(list)) return Empty(h, {symbol: SECTIONS[0].symbol, title: noneOf('items')})
	return List(h, {
		columns: [NAME],
		current: Option.flatMap(Option.fromUndefinedOr(screen), shown => shown.selection.id),
		groups: [{key: 'items', rows: list}],
		key: 'items',
		label: 'Items',
		row: item =>
			TableRow(h, {key: item.id}).children(
				Cell(h, NAME, {name: true}).children(
					Mark(h, {symbol: 'doc.text'}),
					Predicate.isUndefined(screen)
						? Text(h, {text: item.title})
						: RowTarget(
								h,
								{
									href: AppRoute.print(
										AppRoute.Home({search: {item: Option.some(item.id), pane: Option.some('item')}})
									),
									open: link => screen.selection.select(link, ROW_OPEN, item.id)
								},
								{current: Option.contains(screen.selection.id, item.id)}
							).children(item.title),
					Meta(h, item.line)
				)
			)
	})
}

// The items screen drawn for the web: one bar over the items and the one chosen, and Add's dialog over them.
export function Workspace(h: WebHost, screen: ItemsScreen) {
	const ui = webComponents<never>()
	return Option.getOrElse(shellProblem(h, ui, screen), () => {
		const read = paneRead(screen)
		const stale = staleLine(screen)
		return Screen(h).children(
			Shell(h, {
				account: {...screen.accountSignOut, signIn: screen.authenticate},
				app: 'template-app',
				back: Option.map(screen.selection.id, () => ({
					href: AppRoute.print(AppRoute.Home({search: {item: screen.id, pane: Option.some('items')}})),
					label: 'template-app',
					press: screen.selection.back,
					symbol: 'list.bullet'
				})),
				bar: true,
				beside: true,
				detail: Shown.match(shownDetail(screen, read), {
					Item: found =>
						({
							content: () =>
								Answer(h)
									.key(`item:${found.item.id}`)
									.children(
										AnswerLead(h, {
											named: true,
											note: {text: found.item.line, tone: Option.none()},
											value: {text: found.item.title, tone: Option.none()}
										}),
										Prose(h).children(found.item.body)
									),
							read: READY,
							title: found.item.title
						}) satisfies PaneOptions<never>,
					Missing: () => unavailable(h, NOT_FOUND),
					Nothing: () => unavailable(h, noneOf('items')),
					Read: () => ({content: Function.constUndefined, read, title: ''}) satisfies PaneOptions<never>
				}),
				detailKey: screen.id,
				list: {
					content: () => [
						...Option.toArray(
							Option.map(stale, text =>
								Notice(h, {action: screen.retry(Button(h), 'click').children('Retry'), text, tone: 'warning'})
							)
						),
						itemsList(h, screen.list, {screen})
					],
					controls: Toolbar(h, addToolbar(screen)),
					read,
					title: 'template-app'
				},
				name: 'template-app',
				retry: screen.retry,
				sections: []
			}),
			// Add's dialog: the title field, and Cancel and Add at its foot; closed, it stays drawn so it can fade out.
			Dialog(
				h,
				Option.match(screen.draft, {
					onNone: () =>
						({
							actions: [],
							body: [],
							dismiss: screen.cancelAdd,
							label: ADD_ITEM,
							open: false,
							pending: false
						}) satisfies DialogOptions<never>,
					onSome: draft =>
						({
							actions: [
								screen.cancelAdd(Button(h, {disabled: draft.pending}), 'click').children('Cancel'),
								Button(h, {disabled: !screen.canSubmit, form: ADD_FORM, variant: 'primary'}).children(
									draft.pending ? 'Adding…' : 'Add'
								)
							],
							body: screen.add(Form(h, ADD_FORM), 'submit').children(
								Field(h, {
									control: screen
										.editTitle(Input(h, {id: TITLE_FIELD, invalid: Option.isSome(draft.problem)}), 'input')
										.attrs({autocomplete: 'off', placeholder: 'Item title', type: 'text'})
										.disabled(draft.pending)
										.value(draft.title),
									error: Option.getOrUndefined(draft.problem),
									id: TITLE_FIELD,
									label: 'Title'
								})
							),
							dismiss: screen.cancelAdd,
							label: ADD_ITEM,
							open: true,
							pending: draft.pending
						}) satisfies DialogOptions<never>
				})
			),
			...Option.toArray(accountNotice(h, screen.accountSignOut))
		)
	})
}
