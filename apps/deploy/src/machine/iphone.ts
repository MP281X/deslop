import {Array, Function, Option, pipe} from 'effect'

import {SLOTS} from '@deslop/components/board'
import type {FigureOptions} from '@deslop/components/native/figures'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState, boardAxis} from '@deslop/components/native/mirror'
import {Modifier} from '@deslop/components/native/modifiers'
import {chartCell, list, row, rowAction, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {READY} from '@deslop/components/panes'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {DeployScreen} from '#app'

import {MACHINE, boardOfHistory, indexOf, memoryAt, memoryBarsOf, readingTime} from './screen.ts'
import type {Board, HistoryNotice} from './screen.ts'

import type {AppId} from '#inventory/contract.ts'
import {shown} from '#inventory/screen.ts'
import {bytesLabel} from '#metrics/screen.ts'

// The chart's height on the home, and under a detail's title.
export const CHART = {detail: {height: 96, inlineNotice: true}, home: {height: 108, inlineNotice: false}} as const

// What both columns draw from: the history as a board over the range, the app's hue, and the scheme.
export type Directory = {
	readonly board: Option.Option<Board>
	readonly hue: string
	readonly range: DeployScreen['historyRange']
	readonly scheme: Scheme
}

export function directoryOf(screen: DeployScreen, scheme: Scheme) {
	return {
		board: pipe(
			screen.machine,
			Option.flatMap(machine => machine.history),
			Option.map(history => boardOfHistory(history, screen.historyRange))
		),
		hue: palettes[scheme].accent.deploy,
		range: screen.historyRange,
		scheme
	} satisfies Directory
}

// A history problem: red with Retry when asking again can help, else amber.
function noticeRow(screen: DeployScreen, directory: Directory, id: string, notice: HistoryNotice) {
	const palette = palettes[directory.scheme]
	return row<never>(system, {
		action: notice.retry
			? rowAction<never>(system, {disabled: false, hue: directory.hue, label: 'Retry'}, el =>
					screen.retry(el, 'buttonPress')
				)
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
	place: {readonly height: number; readonly inlineNotice: boolean},
	chart: (board: Board) => ReturnType<typeof chartCell<never>>
) {
	const board = Option.getOrUndefined(directory.board)
	if (board !== undefined) {
		return [
			chart(board),
			place.inlineNotice &&
				Option.getOrUndefined(
					Option.map(screen.historyNotice, found =>
						section<never>(system, 'history', '', noticeRow(screen, directory, 'history', found))
					)
				)
		]
	}
	if (screen.historyFailed) {
		return [
			section<never>(
				system,
				'history',
				'',
				noticeRow(screen, directory, 'history', {line: 'Couldn’t load history', retry: true})
			)
		]
	}
	// A figure and the bars' place, drawn as the system's placeholder at the size the chart takes, so nothing under it moves when the bars land.
	return [
		section<never>(
			system,
			'chart',
			'',
			system
				.Column<never>()
				.key('chart')
				.prop('alignment', 'leading')
				.prop('spacing', 12)
				.prop('modifiers', [
					Modifier.cases.redacted.make({reasons: ['placeholder']}),
					Modifier.cases.accessibilityLabel.make({label: 'Loading history'})
				])
				.children(
					system
						.Text<never>()
						.prop('text', '00.0 GB Memory')
						.prop('modifiers', [
							Modifier.cases.font.make({textStyle: Option.some('title2'), weight: Option.some('bold')})
						]),
					system
						.Column<never>()
						.prop('modifiers', [
							Modifier.cases.frame.make({height: Option.some(place.height), maxWidth: Option.some(Infinity)})
						])
				)
		)
	]
}

// What the moment under a finger read, else the latest: every number follows it.
export function momentAt(board: Board, slot: Option.Option<number>) {
	return pipe(
		Option.flatMap(slot, found => indexOf(board, found)),
		Option.getOrElse(() =>
			pipe(board.moments, Array.findLastIndex(Option.isSome), Option.getOrElse(Function.constant(SLOTS - 1)))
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
		up: memoryBarsOf(board, directory.hue, options.id)
	}))
	return BoardState(h, {
		key: options.key,
		props: {
			first: Option.match(directory.board, {onNone: Function.constant(0), onSome: found => found.first}),
			span: directory.range
		},
		view: state =>
			rows(
				historyCells(screen, directory, CHART.detail, board =>
					chartCell<never>(system, {
						chart: Option.getOrUndefined(drawing),
						figures: options.figures,
						height: CHART.detail.height,
						pick: state.pick,
						total: Option.some({
							unit: `RAM · ${readingTime(momentAt(board, state.slot))}`,
							value: shown(memoryAt(momentAt(board, state.slot), options.id), bytesLabel)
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
										row<never>(system, {id: 'disk', name: 'Disk', value: machine.disk}),
										...Option.toArray(
											Option.map(screen.load, value =>
												row<never>(system, {id: 'load', name: 'Load · 1 / 5 / 15 min', value})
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
