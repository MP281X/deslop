import {String, Array, Function, Option, Predicate} from 'effect'

import {PaneRead, READY} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {PrimaryButton, headerActions, list, section, sheet, splitPane} from '@deslop/components/web/split'
import type {ColumnOptions, Sheet} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import type {ItemsScreen} from '#app'
import {AppRoute} from '#reads'

import type {Item} from './contract.ts'
import {STALE, Shown, addToolbar, paneRead, shownDetail, staleLine} from './screen.ts'

const ADD_FORM = 'add-item'

export function itemRow(h: WebHost, item: Item, options: {screen?: ItemsScreen} = {}) {
	const screen = options.screen
	return Row.Root(h, {key: item.id}).children(
		Row.Content(h, {
			current: Predicate.isNotUndefined(screen) && Option.contains(screen.selection.id, item.id),
			target: Predicate.isUndefined(screen)
				? undefined
				: {
						href: AppRoute.print(AppRoute.Home({search: {item: Option.some(item.id), pane: Option.some('item')}})),
						open: (link: ReturnType<typeof RowLink<never>>) => screen.selection.select(link, ROW_OPEN, item.id)
					}
		}).children(
			LogoTile(h, {symbol: 'doc.text'}),
			String.isEmpty(item.line)
				? Row.Title(h, {text: item.title})
				: Row.Labels(h).children(Row.Title(h, {text: item.title}), Row.Line(h).children(item.line))
		)
	)
}

// A detail with nothing to show says why in its place.
function unavailable(line: string) {
	return {
		content: Function.constUndefined,
		read: PaneRead.Failed({message: line, retry: false}),
		title: ''
	} satisfies ColumnOptions<never>
}

// The items screen drawn for the web: the items beside the one chosen, and Add's sheet over them.
export function Workspace(h: WebHost, screen: ItemsScreen) {
	const ui = webComponents<never>()
	return Option.match(shellProblem(h, ui, screen), {
		onNone: () => {
			const read = paneRead(screen)
			const stale = staleLine(screen)
			return h.div.children(
				splitPane(h, {
					app: 'template-app',
					back: Option.map(screen.selection.id, () => ({
						href: AppRoute.print(AppRoute.Home({search: {item: screen.id, pane: Option.some('items')}})),
						label: 'Items',
						press: screen.selection.back,
						symbol: 'list.bullet'
					})),
					detail: Shown.match(shownDetail(screen, read), {
						Item: found =>
							({
								content: () =>
									list(h, {
										key: `item:${found.item.id}`,
										rows: section(
											h,
											'body',
											'',
											Row.Root(h, {key: 'body'}).children(
												Row.Content(h).children(Row.Title(h, {text: found.item.body, wrap: true}))
											)
										)
									}),
								read: READY,
								subtitle: found.item.line,
								title: found.item.title
							}) satisfies ColumnOptions<never>,
						Missing: () => unavailable('Item not found'),
						Nothing: () => unavailable('No items'),
						Read: () => ({content: Function.constUndefined, read, title: ''}) satisfies ColumnOptions<never>
					}),
					detailKey: screen.id,
					list: {
						content: () =>
							list(h, {
								key: 'items',
								rows: section(h, 'items', '', [
									...Option.toArray(
										Option.map(stale, text =>
											Row.Root(h, {key: STALE}).children(
												Row.Content(h).children(Row.Title(h, {text, wrap: true})),
												screen.retry(Row.Action(h, {prominent: true}), 'click').children('Retry')
											)
										)
									),
									...Array.map(screen.list, item => itemRow(h, item, {screen}))
								])
							}),
						controls: headerActions(h, addToolbar(screen)),
						// With nothing to list, and no stale line to show, the list says so in its place.
						read:
							Array.isReadonlyArrayEmpty(screen.list) && Option.isNone(stale) && PaneRead.is('Ready')(read)
								? PaneRead.Failed({message: 'No items', retry: false})
								: read,
						title: 'Items'
					},
					retry: screen.retry
				}),
				// Add's sheet: the title field, and Cancel and Add at its foot; closed, it stays drawn so it can fade out.
				sheet(
					h,
					Option.match(screen.draft, {
						onNone: () =>
							({
								actions: [],
								body: [],
								dismiss: screen.cancelAdd,
								label: 'Add item',
								open: false,
								pending: false
							}) satisfies Sheet<never>,
						onSome: draft =>
							({
								actions: [
									screen
										.cancelAdd(h.button.class('split-button').attr('type', 'button').disabled(draft.pending), 'click')
										.children('Cancel'),
									PrimaryButton(h, {disabled: !screen.canSubmit, form: ADD_FORM}).children(
										draft.pending ? 'Adding…' : 'Add'
									)
								],
								body: [
									screen
										.add(h.form, 'submit')
										.attr('id', ADD_FORM)
										.class('split-add')
										.children(
											screen
												.editTitle(h.input, 'input')
												.attrs({'aria-label': 'Title', autocomplete: 'off', placeholder: 'Item title', type: 'text'})
												.disabled(draft.pending)
												.value(draft.title),
											...Option.toArray(
												Option.map(draft.problem, problem => h.p.attr('role', 'alert').children(problem))
											)
										)
								],
								dismiss: screen.cancelAdd,
								label: 'Add item',
								open: true,
								pending: draft.pending
							}) satisfies Sheet<never>
					})
				),
				...Option.toArray(accountNotice(h, screen.accountSignOut.problem))
			)
		},
		onSome: Function.identity
	})
}
