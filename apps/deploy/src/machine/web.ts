import {Array, Function, Option, pipe} from 'effect'

import type {View} from 'effect/ui'

import {SLOTS, momentLabel, ticksOf} from '@deslop/components/board'
import {accountMenu, signOutChoice} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import type {MirrorBar} from '@deslop/components/slots'
import {kpiStrip} from '@deslop/components/web/hero'
import type {RowLink} from '@deslop/components/web/menu'
import {ROW_OPEN} from '@deslop/components/web/menu'
import {BoardState} from '@deslop/components/web/mirror'
import type {MirrorOptions} from '@deslop/components/web/mirror'
import type {WebHost} from '@deslop/components/web/page'
import {chartCell, list, row, rowAction, section} from '@deslop/components/web/split'
import type {ColumnOptions, RowMark} from '@deslop/components/web/split'

import type {DeployScreen} from '#app'

import {MACHINE, boardOfHistory, historyRead, indexOf, memoryAt, memoryBarsOf, readingTime, usageAt} from './screen.ts'
import type {Board, HistoryNotice, Moment} from './screen.ts'

import type {AppId, ItemId} from '#inventory/contract.ts'
import {shown} from '#inventory/screen.ts'
import {cover} from '#inventory/web.ts'
import {bytesLabel} from '#metrics/screen.ts'

const ERROR = 'var(--design-error)'
const WARNING = 'var(--design-warning)'
export const HUE = 'var(--design-accent-deploy)'

// Colour is for state only: a quiet row has none.
export function colorOf(health: string) {
	if (health === 'error') return ERROR
	if (health === 'warning') return WARNING
	return undefined
}

// A history problem: red with Retry when asking again can help, else amber.
function noticeRow(h: WebHost, screen: DeployScreen, id: string, notice: HistoryNotice) {
	return row(h, {
		action: notice.retry ? rowAction(h, {disabled: false, hue: HUE, label: 'Retry'}, screen.retry) : undefined,
		color: notice.retry ? ERROR : WARNING,
		id,
		name: notice.line
	})
}

// The machine's history notice in its own section under its chart.
export function noticeSection(h: WebHost, screen: DeployScreen, key: string, notice: Option.Option<HistoryNotice>) {
	return Option.getOrUndefined(Option.map(notice, found => section(h, key, '', noticeRow(h, screen, key, found))))
}

// Why a section's history may be missing, with Retry, in the section it belongs to.
export function problemRow(h: WebHost, screen: DeployScreen, id: string, problem: Option.Option<string>) {
	return Option.getOrUndefined(Option.map(problem, line => noticeRow(h, screen, id, {line, retry: true})))
}

// The board and what a tap on its chart chose, which both columns draw from.
export type Directory = {readonly board: Option.Option<Board>}
export type Picked = {readonly at: Option.Option<number>; readonly watch: MirrorOptions['watch']}

export function directoryOf(screen: DeployScreen) {
	return {
		board: pipe(
			screen.machine,
			Option.flatMap(machine => machine.history),
			Option.map(history => boardOfHistory(history, screen.historyRange))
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
	const mark: RowMark = Option.isSome(screen.selection.id) ? 'chosen' : 'shown'
	return {
		active: Option.contains(screen.id, id) ? mark : undefined,
		id,
		link:
			href === undefined
				? undefined
				: {href, open: (link: ReturnType<typeof RowLink<never>>) => screen.selection.select(link, ROW_OPEN, id)}
	} as const
}

// The moment a tap chose, else the latest read: every number follows it.
export function momentOf(board: Board, picked: Picked) {
	const index = Option.getOrElse(picked.at, () =>
		pipe(board.moments, Array.findLastIndex(Option.isSome), Option.getOrElse(Function.constant(SLOTS - 1)))
	)
	return {index, moment: Option.flatten(Option.fromUndefinedOr(board.moments[index]))}
}

// The chart's state, kept around a column's content: a tap or the arrow keys pick a slot, a second tap returns to the whole range.
export function picking(
	h: WebHost,
	key: string,
	screen: DeployScreen,
	board: Board,
	view: (picked: Picked) => View.Content<never>
) {
	return BoardState(h, {
		key,
		props: {first: board.first, range: screen.historyRange},
		view: state =>
			view({at: Option.flatMap(Option.fromUndefinedOr(state.slot), slot => indexOf(board, slot)), watch: state.watch})
	})
}

// Bars over a board's slots under round gridlines, time along the foot.
export function boardChart(
	board: Board,
	screen: Pick<DeployScreen, 'historyRange'>,
	picked: Picked,
	options: {
		readonly format: (value: number) => string
		readonly height: string
		readonly label: string
		readonly up: readonly MirrorBar[]
	}
) {
	const index = momentOf(board, picked).index
	return {
		down: [],
		grid: options.format,
		height: options.height,
		label: `${options.label}, last ${screen.historyRange}`,
		...(picked.watch !== undefined && {moment: {index, text: momentLabel(board, screen.historyRange, index)}}),
		picked: Option.getOrUndefined(picked.at),
		slots: board.moments.length,
		ticks: ticksOf(board, screen.historyRange),
		up: options.up,
		...(picked.watch !== undefined && {watch: picked.watch})
	} satisfies MirrorOptions
}

// A detail's memory chart, the machine's or one service's, which waits for the board and follows a tap on it.
export function withChart(
	h: WebHost,
	screen: DeployScreen,
	directory: Directory,
	key: string,
	options: {readonly id: Option.Option<AppId>; readonly label: string},
	// The chart, or false while there is no board to draw.
	rows: (chart: ReturnType<typeof chartCell<never>>) => ReturnType<typeof list<never>>
) {
	return Option.match(directory.board, {
		onNone: () => rows(false),
		onSome: board =>
			picking(h, key, screen, board, picked =>
				rows(
					chartCell(h, {
						chart: boardChart(board, screen, picked, {
							// The base line needs no unit.
							format: bytes => (bytes === 0 ? '0' : bytesLabel(bytes)),
							height: 'clamp(116px, 20dvh, 216px)',
							label: options.label,
							up: memoryBarsOf(board, HUE, options.id)
						}),
						total: Option.some({
							unit: Option.match(picked.at, {
								onNone: () => `RAM · ${readingTime(momentOf(board, picked).moment)}`,
								onSome: at => `RAM at ${momentLabel(board, screen.historyRange, at)}`
							}),
							value: shown(memoryAt(momentOf(board, picked).moment, options.id), bytesLabel)
						})
					})
				)
			)
	})
}

// A job reads when it runs next, any other service what it held in the moment.
export function workloadRow(
	h: WebHost,
	app: DeployScreen['list'][number],
	options: {
		readonly moment: Option.Option<Moment>
		readonly open?: ReturnType<typeof opening>
		readonly valued: boolean
	}
) {
	const reading = app.job ? app.next : usageAt(options.moment, app.item)
	return row(h, {
		...options.open,
		color: colorOf(app.item.health),
		id: app.id,
		mark: cover(h, app.item),
		name: app.title,
		subtitle: app.reason,
		value: options.valued ? reading : undefined,
		wrap: true
	})
}

// The machine's page: its memory over the range, its disk and its load.
export function machinePage(h: WebHost, screen: DeployScreen, directory: Directory) {
	return Option.match(screen.machine, {
		onNone: () => ({content: Function.constUndefined, read: screen.inventoryRead, title: ''}),
		onSome: machine =>
			({
				content: () =>
					withChart(
						h,
						screen,
						directory,
						`detail:${MACHINE}`,
						{id: Option.none(), label: `${machine.name} memory`},
						chart =>
							list(h, {
								columns: true,
								key: MACHINE,
								rows: [
									kpiStrip(h, 'details', [
										{label: 'CPU', value: machine.cpu},
										{label: 'Disk', value: machine.disk},
										...Option.toArray(Option.map(screen.load, value => ({label: 'Load · 1 / 5 / 15 min', value})))
									]),
									chart,
									chart !== false && noticeSection(h, screen, 'history', screen.historyNotice)
								]
							})
					),
				read: historyRead(screen, directory.board),
				title: machine.name
			}) satisfies ColumnOptions<never>
	})
}
