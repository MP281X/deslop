import {Number, Order, Predicate, Array, Function, Option, Struct, pipe} from 'effect'

import type {View} from 'effect/ui'

import {SLOTS, momentLabel, ticksOf} from '@deslop/components/board'
import {capacityTicks} from '@deslop/components/chart'
import {Figure, capacityFigure, countFormat, fractionFormat, percentFigure, rangeLabel} from '@deslop/components/format'
import {accountMenu, signOutChoice} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import type {MirrorBar} from '@deslop/components/slots'
import {colors} from '@deslop/components/tokens'
import type {RowLink} from '@deslop/components/web/menu'
import {ROW_OPEN} from '@deslop/components/web/menu'
import {BoardState} from '@deslop/components/web/mirror'
import type {MirrorOptions} from '@deslop/components/web/mirror'
import type {WebHost} from '@deslop/components/web/page'
import {LinePlot} from '@deslop/components/web/plot'
import {Row, meter, quantity} from '@deslop/components/web/row'
import {chartCell, section} from '@deslop/components/web/split'
import type {ColumnOptions, list} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import type {DeployScreen} from '#app'

import {MACHINE, NEARLY_FULL, boardOfHistory, cpuAt, indexOf, memoryAt, memoryBarsOf, readingTime} from './screen.ts'
import type {Board, HistoryNotice} from './screen.ts'

import type {AppId, ItemId} from '#inventory/contract.ts'
import {shown} from '#inventory/screen.ts'
import {NO_USAGE, bytesLabel, meansOf} from '#metrics/screen.ts'

// Colour is for state only: a quiet row has none.
export function toneOf(health: string) {
	if (health === 'error') return 'error' as const
	if (health === 'warning') return 'warning' as const
	return undefined
}

// A history problem: red with Retry when asking again can help, else amber.
function noticeRow(h: WebHost, screen: DeployScreen, id: string, notice: HistoryNotice) {
	return Row.Root(h, {key: id}).children(
		Row.Content(h).children(Row.Title(h, {text: notice.line, tone: notice.retry ? 'error' : 'warning'})),
		notice.retry && screen.retry(Row.Action(h, {prominent: true}), 'click').children('Retry')
	)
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
export type Directory = {
	readonly board: Option.Option<Board>
	// The range's coverage-weighted means for the machine and every app, as the iPhone's list reads them.
	readonly means: Option.Option<ReturnType<typeof meansOf>>
}
export type Picked = {readonly at: Option.Option<number>; readonly watch: MirrorOptions['watch']}

export function directoryOf(screen: DeployScreen) {
	const history = Option.flatMap(screen.machine, Struct.get('history'))
	return {
		board: Option.map(history, found => boardOfHistory(found, screen.historyRange)),
		means: Option.map(history, found => meansOf(found.samples))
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
		active: Option.isSome(screen.selection.id) && Option.contains(screen.id, id),
		id,
		link: Predicate.isUndefined(href)
			? undefined
			: {href, open: (link: ReturnType<typeof RowLink<never>>) => screen.selection.select(link, ROW_OPEN, id)}
	} as const
}

// The moment a tap chose, else the latest read: every number follows it.
export function momentOf(board: Board, picked: Picked) {
	const index = Option.getOrElse(picked.at, () =>
		pipe(
			board.moments,
			Array.findLastIndex(Option.isSome),
			Option.getOrElse(Function.constant(Number.decrement(SLOTS)))
		)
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
		readonly height: MirrorOptions['height']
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
		...(Predicate.isNotUndefined(picked.watch) && {
			moment: {index, text: momentLabel(board, screen.historyRange, index)}
		}),
		picked: Option.getOrUndefined(picked.at),
		slots: board.moments.length,
		ticks: ticksOf(board, screen.historyRange),
		up: options.up,
		...(Predicate.isNotUndefined(picked.watch) && {watch: picked.watch})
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
							up: memoryBarsOf(board, colors.ink2, options.id)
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

// One reading of the machine: a ring of its capacity, its figure and what it is, then its range across the pane.
function band(
	h: WebHost,
	key: string,
	options: {
		readonly chart: View.Input<never>
		readonly fraction: number
		readonly mark?: View.Input<never>
		readonly note: string
		readonly value: Figure
	}
) {
	const tone = options.fraction >= NEARLY_FULL ? 'warning' : 'healthy'
	return h.div
		.key(key)
		.class('deploy-band')
		.children(
			h.div
				.class('deploy-band-sum')
				.children(
					options.mark ?? meter(h, options.fraction, {ring: 44, thickness: 0.24, tone}),
					h.div.children(h.b.children(Row.Figure(h, options.value)), h.small.children(options.note))
				),
			options.chart
		)
}

// The machine's page: CPU, RAM and disk, each a ring of what it has beside its range, then its load.
export function machinePage(h: WebHost, screen: DeployScreen, directory: Directory) {
	return Option.match(screen.machine, {
		onNone: () => ({content: Function.constUndefined, controls: undefined, read: screen.inventoryRead, title: ''}),
		onSome: machine =>
			({
				content: () =>
					Option.match(directory.board, {
						onNone: () => noticeSection(h, screen, 'history', screen.historyNotice),
						onSome: board => {
							const last = Number.decrement(board.moments.length)
							const times = [
								momentLabel(board, screen.historyRange, 0),
								momentLabel(board, screen.historyRange, Number.round(last / 2, 0)),
								'now'
							]
							const cpus = Array.map(board.moments, moment => cpuAt(moment, Option.none()))
							const usage = Option.match(directory.means, {
								onNone: Function.constant(NO_USAGE),
								onSome: Struct.get('machine')
							})
							const cpu = Option.getOrElse(usage.cpu, Function.constant(0))
							const ram = Option.getOrElse(usage.memory, Function.constant(0)) / 1e9
							const ramTotal = machine.memoryTotal / 1e9
							const diskTotal = machine.diskTotal / 1e9
							const disk = Option.getOrElse(machine.diskUsed, Function.constant(0)) / 1e9
							const seen = Array.getSomes(cpus)
							const spread = Array.isReadonlyArrayNonEmpty(seen)
								? ` · ${fractionFormat.format(Array.min(seen, Order.Number))}–${fractionFormat.format(Array.max(seen, Order.Number))} %`
								: ''
							const loads = pipe(machine.history, Option.map(Struct.get('load')), Option.getOrElse(Array.empty<number>))
							const loadTop = Number.max(2, Array.reduce(loads, 0, Number.max))
							return h.div.key(MACHINE).children(
								noticeSection(h, screen, 'history', screen.historyNotice),
								band(h, 'cpu', {
									chart: LinePlot(h, {
										label: `CPU, last ${rangeLabel(screen.historyRange)}`,
										points: cpus,
										tickLabel: value => countFormat.format(value),
										ticks: [0, 50, 100],
										times
									}),
									fraction: cpu / 100,
									note: `CPU${spread}`,
									value: percentFigure(cpu)
								}),
								ramTotal > 0 &&
									band(h, 'ram', {
										chart: LinePlot(h, {
											label: `RAM in GB, last ${rangeLabel(screen.historyRange)}`,
											points: Array.map(board.moments, moment =>
												Option.map(memoryAt(moment, Option.none()), bytes => bytes / 1e9)
											),
											tickLabel: value => fractionFormat.format(value),
											ticks: capacityTicks(ramTotal),
											times
										}),
										fraction: ram / ramTotal,
										note: `RAM · of ${fractionFormat.format(ramTotal)} GB`,
										value: capacityFigure(ram)
									}),
								diskTotal > 0 &&
									band(h, 'disk', {
										chart: LinePlot(h, {
											label: `Disk in GB, last ${rangeLabel(screen.historyRange)}`,
											points: Array.map(board.moments, moment =>
												pipe(
													moment,
													Option.flatMap(Struct.get('storage')),
													Option.map(bytes => bytes / 1e9)
												)
											),
											tickLabel: value => countFormat.format(value),
											ticks: capacityTicks(diskTotal),
											times
										}),
										fraction: disk / diskTotal,
										note: `Disk · of ${countFormat.format(diskTotal)} GB`,
										value: capacityFigure(disk)
									}),
								Array.isReadonlyArrayNonEmpty(loads) &&
									band(h, 'load', {
										chart: h.div.class('deploy-loads').children(
											pipe(
												loads,
												Array.zip(['1 min', '5 min', '15 min']),
												Array.map(average =>
													h.div
														.key(average[1])
														.children(
															h.small.children(average[1]),
															quantity(
																h,
																average[0] / loadTop,
																Figure.make({prefix: '', slot: 'none', unit: '', value: average[0].toFixed(2)}),
																{tone: 'healthy', width: 40}
															)
														)
												)
											)
										),
										fraction: 0,
										mark: LogoTile(h, {symbol: 'waveform.path.ecg'}),
										note: 'Load · 1 min',
										value: Figure.make({
											prefix: '',
											slot: 'none',
											unit: '',
											value: Array.headNonEmpty(loads).toFixed(2)
										})
									})
							)
						}
					}),
				controls: h.span.class('deploy-last').children(`Last ${rangeLabel(screen.historyRange)}`),
				lead: LogoTile(h, {symbol: 'server.rack'}),
				read: screen.historyRead,
				status: Row.State(h, 'healthy', 'Online'),
				title: machine.name
			}) satisfies ColumnOptions<never>
	})
}
