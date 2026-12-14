import {Number, Array, Function, Option, Struct, pipe} from 'effect'

import {SLOTS} from '@deslop/components/board'
import type {FigureOptions} from '@deslop/components/native/figures'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState, boardAxis} from '@deslop/components/native/mirror'
import {chartCell, list, row, rowAction, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {PaneRead, READY} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'

import type {DeployScreen} from '#app'

import {MACHINE, boardOfHistory, indexOf, memoryAt, memoryBarsOf, readingTime} from './screen.ts'
import type {Board, HistoryNotice} from './screen.ts'

import type {AppId} from '#inventory/contract.ts'
import {shown} from '#inventory/screen.ts'
import {bytesLabel} from '#metrics/screen.ts'

// What both columns draw from: the history as a board over the range, the label colour, and the scheme.
export type Directory = {
	readonly board: Option.Option<Board>
	readonly ink: string
	readonly range: DeployScreen['historyRange']
	readonly theme: Theme
}

export function directoryOf(screen: DeployScreen, theme: Theme) {
	return {
		board: pipe(
			screen.machine,
			Option.flatMap(Struct.get('history')),
			Option.map(history => boardOfHistory(history, screen.historyRange))
		),
		ink: iphonePalettes[theme.scheme].ink,
		range: screen.historyRange,
		theme
	} satisfies Directory
}

// A history problem: red with Retry when asking again can help, else amber.
function noticeRow(screen: DeployScreen, directory: Directory, id: string, notice: HistoryNotice) {
	const palette = iphonePalettes[directory.theme.scheme]
	return row<never>(system, directory.theme, {
		action: notice.retry
			? rowAction<never>(system, {disabled: false, label: 'Retry'}, el => screen.retry(el, 'buttonPress'))
			: undefined,
		color: notice.retry ? palette.error : palette.warning,
		id,
		name: notice.line
	})
}

// Why a section's history may be missing, with Retry, in the section it belongs to.
export function problemRow(screen: DeployScreen, directory: Directory, id: string, problem: Option.Option<string>) {
	return Option.getOrUndefined(Option.map(problem, line => noticeRow(screen, directory, id, {line, retry: true})))
}

// A refresh failure must not push the service under the finger away. Keep Retry in the list’s status bar.
export function historyStatus(screen: DeployScreen, directory: Directory) {
	if (Option.isNone(directory.board)) return undefined
	return Option.getOrUndefined(
		Option.map(screen.historyNotice, notice =>
			notice.retry
				? screen.retry(system.Button<never>().key('retry-history').prop('label', 'Retry history'), 'buttonPress')
				: system.Text<never>().key('history-status').prop('text', notice.line)
		)
	)
}

// Only the plot waits for history. A detail carries its own notice when the list is out of sight.
export function historyCells(
	screen: DeployScreen,
	directory: Directory,
	place: {readonly inlineNotice: boolean},
	chart: () => ReturnType<typeof chartCell<never>>
) {
	if (Option.isSome(directory.board)) {
		return [
			chart(),
			place.inlineNotice &&
				Option.getOrUndefined(
					Option.map(screen.historyNotice, found =>
						section<never>(system, 'history', '', noticeRow(screen, directory, 'history', found))
					)
				)
		]
	}
	if (PaneRead.is('Failed')(screen.historyRead)) {
		return [
			section<never>(
				system,
				'history',
				'',
				noticeRow(screen, directory, 'history', {line: screen.historyRead.message, retry: screen.historyRead.retry})
			)
		]
	}
	return [chart()]
}

// What the moment under a finger read, else the latest: every number follows it.
export function momentAt(board: Board, slot: Option.Option<number>) {
	return pipe(
		Option.flatMap(slot, found => indexOf(board, found)),
		Option.getOrElse(() =>
			pipe(
				board.moments,
				Array.findLastIndex(Option.isSome),
				Option.getOrElse(Function.constant(Number.decrement(SLOTS)))
			)
		),
		index => Option.flatten(Option.fromUndefinedOr(board.moments[index]))
	)
}

// A detail's list under its memory chart, the machine's or one service's, where a finger across the bars names each moment. The list is there from the first frame: only the chart waits for the history, in a place kept for it.
export function withChart(
	h: PhoneHost,
	screen: DeployScreen,
	directory: Directory,
	options: {
		// The numbers beside memory in the chart's header, such as the service's CPU now.
		readonly figures: readonly FigureOptions[]
		readonly id: Option.Option<AppId>
		readonly key: string
	},
	rows: (chart: ReturnType<typeof historyCells>) => ReturnType<typeof list<never>>
) {
	const drawing = Option.map(directory.board, board => ({
		...boardAxis(board, directory.range),
		down: [],
		unit: 'bytes' as const,
		up: memoryBarsOf(board, directory.ink, options.id)
	}))
	return BoardState(h, {
		key: options.key,
		props: {
			first: Option.match(directory.board, {onNone: Function.constant(0), onSome: found => found.first}),
			span: directory.range
		},
		view: state =>
			rows(
				historyCells(screen, directory, {inlineNotice: true}, () =>
					chartCell<never>(system, directory.theme, {
						chart: Option.getOrUndefined(drawing),
						figures: options.figures,
						pick: state.pick,
						total: Option.some({
							unit: `RAM · ${readingTime(Option.flatMap(directory.board, board => momentAt(board, state.slot)))}`,
							value: shown(
								memoryAt(
									Option.flatMap(directory.board, board => momentAt(board, state.slot)),
									options.id
								),
								bytesLabel
							)
						})
					})
				)
			)
	})
}

// The machine's page: its memory over the range, its disk and its load beside it.
export function machinePage(h: PhoneHost, screen: DeployScreen, directory: Directory) {
	return Option.match(screen.machine, {
		onNone: () => ({content: Function.constUndefined, read: screen.inventoryRead, title: ''}),
		onSome: machine =>
			({
				content: () =>
					withChart(
						h,
						screen,
						directory,
						{figures: [{label: 'CPU', value: machine.cpu}], id: Option.none(), key: `detail:${MACHINE}`},
						chart =>
							list<never>(system, {
								key: MACHINE,
								rows: [
									...chart,
									section<never>(system, 'resources', '', [
										row<never>(system, directory.theme, {id: 'disk', name: 'Disk', value: machine.disk}),
										...Option.toArray(
											Option.map(screen.load, values =>
												row<never>(system, directory.theme, {
													id: 'load',
													name: 'Load · 1, 5 and 15 min',
													value: Array.join(values, ' · ')
												})
											)
										)
									])
								]
							})
					),
				read: READY,
				title: machine.name
			}) satisfies ColumnOptions<never>
	})
}
