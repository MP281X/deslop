import {Function, Option, Predicate, Struct, pipe} from 'effect'

import type {View} from 'effect/ui'

import {accountMenu, signOutChoice} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import type {RowLink} from '@deslop/components/web/menu'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import type {ColumnOptions, list} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import type {DeployScreen} from '#app'

import {MACHINE, boardOfHistory, type Board} from './screen.ts'

import {LIVE, type ProcessPick} from '#app-detail/screen.ts'
import {resourceBands} from '#home/view.ts'
import type {ItemId} from '#inventory/contract.ts'
import {itemOwner} from '#inventory/shared.ts'

// Colour is for state only: a quiet row has none.
export function toneOf(health: string) {
	if (health === 'error') return 'error' as const
	if (health === 'warning') return 'warning' as const
	return undefined
}

export function problemRow(h: WebHost, id: string, problem: Option.Option<string>) {
	return Option.getOrUndefined(
		Option.map(problem, text =>
			Row.Root(h, {key: id}).children(Row.Content(h).children(Row.Title(h, {text, tone: 'warning'})))
		)
	)
}

// The hour's history as a board, which both columns draw from.
export type Directory = {readonly board: Option.Option<Board>}
export function directoryOf(screen: DeployScreen) {
	return {
		board: pipe(
			screen.machine,
			Option.flatMap(Struct.get('history')),
			Option.map(found => boardOfHistory(found, 'hour'))
		)
	} satisfies Directory
}

// The signed-in account's menu: who it is and how to sign out.
export function accountToolbar(screen: DeployScreen) {
	return {
		actions: accountMenu({account: screen.signOutAccount, app: 'Deploy', pending: screen.accountSignOut.pending}),
		choose: signOutChoice(screen.choose, screen.accountSignOut.pressWhen)
	} satisfies ToolbarOptions
}

// The row's address, and whether it is the one the detail shows.
export function opening(screen: DeployScreen, id: ItemId) {
	const href = screen.href(id)
	return {
		active: Option.contains(screen.id, id),
		id,
		link: Predicate.isUndefined(href)
			? undefined
			: {href, open: (link: ReturnType<typeof RowLink<never>>) => screen.selection.select(link, ROW_OPEN, id)}
	} as const
}

// Last-hour CPU and RAM histories on fixed 0–100% of real machine capacity.
export function withChart(
	h: WebHost,
	screen: DeployScreen,
	directory: Directory,
	app: NonNullable<DeployScreen['detail']>,
	rows: (chart: readonly View.Content<never>[], pick: ProcessPick) => ReturnType<typeof list<never>>
) {
	const board = Option.getOrUndefined(directory.board)
	const machine = Option.getOrUndefined(screen.machine)
	if (!app.charted) return rows([], LIVE)
	if (Predicate.isUndefined(board) || Predicate.isUndefined(machine)) {
		const text = screen.history === 'pending' ? 'Reading history…' : 'History unavailable'
		return rows(
			[Row.Root(h, {key: 'usage'}).children(Row.Content(h).children(Row.Title(h, {text, tone: 'inactive'})))],
			LIVE
		)
	}
	const id = Option.some(itemOwner(app.item))
	return rows(
		[
			h.div
				.key('usage')
				.class('split-chart')
				.children(resourceBands(h, board, machine, id))
		],
		LIVE
	)
}

// The machine's page: last-hour CPU, RAM and Disk histories on fixed 0–100% of real capacity.
export function machinePage(h: WebHost, screen: DeployScreen, directory: Directory) {
	return Option.match(screen.machine, {
		onNone: () => ({content: Function.constUndefined, controls: undefined, read: screen.inventoryRead, title: ''}),
		onSome: machine =>
			({
				content: () =>
					Option.match(directory.board, {
						onNone: Function.constUndefined,
						onSome: board => resourceBands(h, board, machine, Option.none()).key(MACHINE)
					}),
				lead: LogoTile(h, {symbol: 'server.rack'}),
				read: screen.historyRead,
				title: machine.name
			}) satisfies ColumnOptions<never>
	})
}
