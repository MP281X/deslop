import {Number, Order, Predicate, Array, Function, Option, Struct, pipe} from 'effect'

import type {View} from 'effect/ui'

import {SLOTS, momentLabel, slotIndex} from '@deslop/components/board'
import {capacityTicks, roundScale} from '@deslop/components/chart'
import {
	Figure,
	capacityFigure,
	figureText,
	memoryFigure,
	countFormat,
	fractionFormat,
	percentFigure,
	rangeLabel
} from '@deslop/components/format'
import {accountMenu, signOutChoice} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import type {RowLink} from '@deslop/components/web/menu'
import {ROW_OPEN} from '@deslop/components/web/menu'
import {BoardState} from '@deslop/components/web/mirror'
import type {MirrorOptions} from '@deslop/components/web/mirror'
import type {WebHost} from '@deslop/components/web/page'
import {LinePlot} from '@deslop/components/web/plot'
import {Row, meter, quantity} from '@deslop/components/web/row'
import {section} from '@deslop/components/web/split'
import type {ColumnOptions, list} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import type {DeployScreen} from '#app'

import {MACHINE, NEARLY_FULL, loadFigure, boardOfHistory, cpuAt, memoryAt, readingTime} from './screen.ts'
import type {Board, HistoryNotice} from './screen.ts'

import type {ItemId} from '#inventory/contract.ts'
import {itemOwner} from '#inventory/shared.ts'
import {NO_USAGE, meansOf} from '#metrics/screen.ts'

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
export type Picked = {readonly at: Option.Option<number>; readonly watch: NonNullable<MirrorOptions['watch']>}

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
		active: Option.contains(screen.id, id),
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
			view({at: Option.flatMap(Option.fromUndefinedOr(state.slot), slot => slotIndex(board, slot)), watch: state.watch})
	})
}

function plotTimes(board: Board, range: DeployScreen['historyRange']) {
	const last = Number.decrement(board.moments.length)
	return [momentLabel(board, range, 0), momentLabel(board, range, Number.round(last / 2, 0)), 'now']
}

// One reading of the machine: a ring of its capacity, its figure and what it is, then its range across the pane.
function band(
	h: WebHost,
	key: string,
	options: {
		readonly chart?: View.Input<never> | undefined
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

// An app has no dedicated capacity. Keep its absolute readings and scale each line to its own peak.
export function withChart(
	h: WebHost,
	screen: DeployScreen,
	directory: Directory,
	app: NonNullable<DeployScreen['detail']>,
	rows: (chart: readonly View.Content<never>[]) => ReturnType<typeof list<never>>
) {
	const board = Option.getOrUndefined(directory.board)
	if (!app.charted) return rows([])
	if (Predicate.isUndefined(board)) {
		return rows(
			Option.toArray(
				Option.map(app.cpu, cpu =>
					Row.Root(h, {key: 'cpu'}).children(
						Row.Content(h).children(Row.Title(h, {text: 'CPU'}), Row.Figure(h, percentFigure(cpu)))
					)
				)
			)
		)
	}
	const id = Option.some(itemOwner(app.item))
	const times = plotTimes(board, screen.historyRange)
	const cpus = Array.map(board.moments, moment => cpuAt(moment, id))
	const memory = Array.map(board.moments, moment => memoryAt(moment, id))
	return picking(h, `detail:${app.item.id}`, screen, board, picked => {
		const selected = momentOf(board, picked)
		const time = Option.isSome(picked.at)
			? momentLabel(board, screen.historyRange, selected.index)
			: readingTime(selected.moment)
		function line(
			key: string,
			points: readonly Option.Option<number>[],
			value: Option.Option<number>,
			format: (reading: number) => Figure
		) {
			const readings = Array.getSomes(points)
			if (Array.isArrayEmpty(readings) && Option.isNone(value)) return false
			const top = roundScale(Number.max(key === 'CPU' ? 0.2 : 1e6, Array.reduce(readings, 0, Number.max)))
			const figure = Option.match(value, {
				onNone: () => Figure.make({prefix: '', slot: 'none', unit: '', value: '—'}),
				onSome: format
			})
			return band(h, key, {
				chart: Array.isArrayEmpty(readings)
					? undefined
					: LinePlot(h, {
							label: `${key}, last ${rangeLabel(screen.historyRange)}`,
							points,
							scrub: {
								index: selected.index,
								picked: Option.isSome(picked.at),
								text: `${time}, ${figureText(figure)}`,
								watch: picked.watch
							},
							tickLabel: reading => (reading === 0 ? '0' : figureText(format(reading))),
							ticks: capacityTicks(top),
							times
						}),
				fraction: 0,
				mark: LogoTile(h, {symbol: key === 'CPU' ? 'waveform.path.ecg' : 'server.rack'}),
				note: `${key} · ${key === 'CPU' && Option.isNone(picked.at) ? screen.inventoryTime : time}`,
				value: figure
			})
		}
		return rows([
			h.div
				.key('usage')
				.class('split-chart')
				.children(
					line('CPU', cpus, Option.isSome(picked.at) ? cpuAt(selected.moment, id) : app.cpu, percentFigure),
					line('RAM', memory, memoryAt(selected.moment, id), bytes => memoryFigure(bytes / 1e6))
				)
		])
	})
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
							const times = plotTimes(board, screen.historyRange)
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
															quantity(h, average[0] / loadTop, loadFigure(average[0]), {tone: 'healthy', width: 40})
														)
												)
											)
										),
										fraction: 0,
										mark: LogoTile(h, {symbol: 'waveform.path.ecg'}),
										note: 'Load · 1 min',
										value: loadFigure(Array.headNonEmpty(loads))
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
