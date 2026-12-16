import {Number, Predicate, Array, Function, Option, Struct, pipe} from 'effect'

import type {View} from 'effect/ui'

import {momentLabel} from '@deslop/components/board'
import {capacityTicks, roundScale} from '@deslop/components/chart'
import {
	Figure,
	capacityFigure,
	figureText,
	memoryFigure,
	tickFormat,
	percentFigure,
	rangeLabel
} from '@deslop/components/format'
import {accountMenu, signOutChoice} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import {Icon} from '@deslop/components/web'
import type {RowLink} from '@deslop/components/web/menu'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {LinePlot} from '@deslop/components/web/plot'
import {Row, meter} from '@deslop/components/web/row'
import {figureSection, section} from '@deslop/components/web/split'
import type {ColumnOptions, list} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import type {DeployScreen} from '#app'
import {HOUR} from '#reads'

import {
	MACHINE,
	NEARLY_FULL,
	RESOURCE_SYMBOLS,
	type Resource,
	boardOfHistory,
	cpuAt,
	memoryAt,
	momentAt,
	readingTime,
	dayLabel,
	dayReadout,
	ChartState,
	chartPick,
	type ChartParts,
	type Board
} from './screen.ts'

import {LIVE, type ProcessPick} from '#app-detail/screen.ts'
import type {AppId, ItemId} from '#inventory/contract.ts'
import {itemOwner} from '#inventory/shared.ts'
import {NO_USAGE, meansOf} from '#metrics/screen.ts'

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

// The board and what a tap on its chart chose, which both columns draw from.
export type Directory = {
	readonly board: Option.Option<Board>
	// The ten days behind the hour, once read, and whether they are.
	readonly context: {readonly board: Option.Option<Board>; readonly state: DeployScreen['context']['state']}
	// The hour's coverage-weighted means for the machine and every app, as the iPhone's list reads them.
	readonly means: Option.Option<ReturnType<typeof meansOf>>
}
export function directoryOf(screen: DeployScreen) {
	const history = Option.flatMap(screen.machine, Struct.get('history'))
	return {
		board: Option.map(history, found => boardOfHistory(found, 'hour')),
		context: {
			board: Option.map(screen.context.history, found => boardOfHistory(found, 'days')),
			state: screen.context.state
		},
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

function plotTimes(board: Board, label: (board: Board, index: number) => string) {
	const last = Number.decrement(board.moments.length)
	return [label(board, 0), label(board, Number.round(last / 2, 0)), 'now']
}

// One reading of the machine: a ring of its capacity, its label, then its range across the pane.
function band(
	h: WebHost,
	key: string,
	options: {
		readonly chart?: View.Input<never> | undefined
		readonly fraction?: number | undefined
		readonly mark?: View.Content<never>
		readonly note: Resource
		readonly picked?: boolean
		readonly value?: Figure | undefined
	}
) {
	const active = (options.fraction ?? 0) >= NEARLY_FULL ? 'warning' : 'healthy'
	const tone = Predicate.isUndefined(options.fraction) ? 'inactive' : active
	const figure = Option.map(Option.fromUndefinedOr(options.value), figureText)

	const label = `${options.note} ${Predicate.isUndefined(options.fraction) ? 'unavailable' : Option.getOrElse(figure, Function.constant('—'))}`
	return h.div
		.key(key)
		.class('deploy-band')
		.children(
			h.div.class('deploy-band-sum').children(
				Predicate.isUndefined(options.mark)
					? h.span
							.class('deploy-dial')
							.attr('title', label)
							.children(
								meter(h, options.fraction ?? 0, {label, ring: 52, thickness: 0.16, tone}),
								Icon(h, RESOURCE_SYMBOLS[options.note], 20)
							)
					: [
							options.mark,
							h.div.children(
								h.b.attr('title', Option.getOrUndefined(figure)).children(options.note),
								options.picked === true && h.span.class('deploy-picked').children(Option.getOrUndefined(figure))
							)
						]
			),
			options.chart
		)
}

// A line that says what a chart's place holds instead: still reading, or nothing read.
function quietRow(h: WebHost, key: string, text: string) {
	return Row.Root(h, {key}).children(Row.Content(h).children(Row.Title(h, {text, tone: 'inactive'})))
}

function contextSection(
	h: WebHost,
	directory: Directory,
	id: Option.Option<AppId>,
	selection: Option.Option<ChartParts['days']>
) {
	const picked = Option.getOrUndefined(selection)
	const board = Option.getOrUndefined(directory.context.board)
	const index = Option.getOrUndefined(picked?.at ?? Option.none())
	const title = Predicate.isUndefined(index) || Predicate.isUndefined(board) ? 'Last 10 days' : dayReadout(board, index)
	if (directory.context.state === 'pending') return section(h, 'context', title, quietRow(h, 'reading', 'Reading…'))
	if (Predicate.isUndefined(board)) {
		return section(h, 'context', title, problemRow(h, 'context-problem', Option.some('Couldn’t read 10 days')))
	}
	const times = plotTimes(board, dayLabel)
	const time = dayReadout(board, index ?? Number.decrement(board.moments.length))
	const cpus = Array.map(board.moments, moment => cpuAt(moment, id))
	const memory = Array.map(board.moments, moment => Option.map(memoryAt(moment, id), bytes => bytes / 1e9))
	if (Array.isArrayEmpty(Array.getSomes(cpus)) && Array.isArrayEmpty(Array.getSomes(memory))) {
		return section(h, 'context', title, quietRow(h, 'empty', 'No readings in 10 days'))
	}
	const machine = Option.isNone(id)
	const cpuTop = machine ? 100 : roundScale(Number.max(0.2, Array.reduce(Array.getSomes(cpus), 0, Number.max)))
	const ramTop = roundScale(Number.max(0.001, Array.reduce(Array.getSomes(memory), 0, Number.max)))
	function line(key: Resource, points: typeof cpus, ticks: readonly number[]) {
		const at = index ?? Number.decrement(points.length)
		const figure = Option.match(points[at] ?? Option.none(), {
			onNone: () => Figure.make({prefix: '', slot: 'none', unit: '', value: '—'}),
			onSome: value => (key === 'CPU' ? percentFigure(value) : memoryFigure(value * 1000))
		})
		return band(h, `context-${key}`, {
			chart: LinePlot(h, {
				label: `${key === 'CPU' ? 'CPU' : 'RAM in GB'}, last 10 days`,
				points,
				scrub: Predicate.isUndefined(picked)
					? undefined
					: {index: at, picked: Option.isSome(picked.at), text: `${time}, ${figureText(figure)}`, watch: picked.watch},
				tickLabel: value => tickFormat.format(value),
				ticks,
				times
			}),
			fraction: 0,
			mark: LogoTile(h, {symbol: RESOURCE_SYMBOLS[key]}),
			note: key,
			picked: Predicate.isNotUndefined(index),
			value: figure
		})
	}
	return figureSection(
		h,
		'context',
		title,
		h.div
			.class('split-chart deploy-context')
			.children(
				line('CPU', cpus, machine ? [0, 50, 100] : capacityTicks(cpuTop)),
				line('RAM', memory, capacityTicks(ramTop))
			)
	)
}

// An app has no dedicated capacity. Keep its absolute readings and scale each line to its own peak.
export function withChart(
	h: WebHost,
	directory: Directory,
	app: NonNullable<DeployScreen['detail']>,
	// The chart's pick reaches the rows too, so the processes follow the slot the figures do.
	rows: (chart: readonly View.Content<never>[], pick: ProcessPick) => ReturnType<typeof list<never>>
) {
	const board = Option.getOrUndefined(directory.board)
	if (!app.charted) return rows([], LIVE)
	const id = Option.some(itemOwner(app.item))
	return ChartState(h, {
		key: `detail:${app.item.id}`,
		props: {days: Option.getOrUndefined(directory.context.board)?.first ?? 0, hour: board?.first ?? 0},
		view: state => {
			const context = contextSection(h, directory, id, Option.some(state.days))
			const pick = chartPick(directory, state)
			if (Predicate.isUndefined(board)) {
				return rows(
					[
						...Option.toArray(
							Option.map(app.cpu, cpu =>
								Row.Root(h, {key: 'cpu'}).children(
									Row.Content(h).children(Row.Title(h, {text: 'CPU'}), Row.Figure(h, percentFigure(cpu)))
								)
							)
						),
						context
					],
					pick
				)
			}
			const picked = state.hour
			const times = plotTimes(board, (found, index) => momentLabel(found, HOUR, index))
			const cpus = Array.map(board.moments, moment => cpuAt(moment, id))
			const memory = Array.map(board.moments, moment => memoryAt(moment, id))
			const selected = momentAt(board, picked.at)
			const time = Option.isSome(picked.at) ? momentLabel(board, HOUR, selected.index) : readingTime(selected.moment)
			function line(
				key: Resource,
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
								label: `${key}, last ${rangeLabel(HOUR)}`,
								points,
								scrub: {
									index: selected.index,
									picked: Option.isSome(picked.at),
									text: `${time}, ${figureText(figure)}`,
									watch: picked.watch
								},
								tickLabel: reading => {
									if (reading === 0) return '0'
									return key === 'CPU' ? `${tickFormat.format(reading)} %` : figureText(format(reading))
								},
								ticks: capacityTicks(top),
								times
							}),
					fraction: 0,
					mark: LogoTile(h, {symbol: RESOURCE_SYMBOLS[key]}),
					note: key,
					picked: Option.isSome(picked.at),
					value: figure
				})
			}
			const cpuLine = line('CPU', cpus, Option.isSome(picked.at) ? cpuAt(selected.moment, id) : app.cpu, percentFigure)
			const ramLine = line('RAM', memory, memoryAt(selected.moment, id), bytes => memoryFigure(bytes / 1e6))
			return rows(
				[
					cpuLine === false && ramLine === false
						? quietRow(h, 'usage', 'No readings in the last hour')
						: h.div.key('usage').class('split-chart').children(cpuLine, ramLine),
					context
				],
				pick
			)
		}
	})
}

// The machine's page: CPU, RAM and disk, each a ring of what it has beside its range.
export function machinePage(h: WebHost, screen: DeployScreen, directory: Directory) {
	return Option.match(screen.machine, {
		onNone: () => ({content: Function.constUndefined, controls: undefined, read: screen.inventoryRead, title: ''}),
		onSome: machine =>
			({
				content: () =>
					Option.match(directory.board, {
						onNone: Function.constUndefined,
						onSome: board => {
							const times = plotTimes(board, (found, index) => momentLabel(found, HOUR, index))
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
							return h.div.key(MACHINE).children(
								diskTotal > 0 &&
									band(h, 'disk', {
										chart: LinePlot(h, {
											label: `Disk used in GB, last ${rangeLabel(HOUR)}`,
											points: Array.map(board.moments, moment =>
												pipe(
													moment,
													Option.flatMap(Struct.get('storage')),
													Option.map(bytes => bytes / 1e9)
												)
											),
											tickLabel: value => tickFormat.format(value),
											ticks: capacityTicks(diskTotal),
											times
										}),
										fraction: Option.isNone(machine.diskUsed) ? undefined : disk / diskTotal,
										note: 'Disk used',
										value: capacityFigure(disk)
									}),
								band(h, 'cpu', {
									chart: LinePlot(h, {
										label: `CPU, last ${rangeLabel(HOUR)}`,
										points: cpus,
										tickLabel: value => tickFormat.format(value),
										ticks: [0, 50, 100],
										times
									}),
									fraction: Option.isNone(usage.cpu) ? undefined : cpu / 100,
									note: 'CPU',
									value: percentFigure(cpu)
								}),
								ramTotal > 0 &&
									band(h, 'ram', {
										chart: LinePlot(h, {
											label: `RAM in GB, last ${rangeLabel(HOUR)}`,
											points: Array.map(board.moments, moment =>
												Option.map(memoryAt(moment, Option.none()), bytes => bytes / 1e9)
											),
											tickLabel: value => tickFormat.format(value),
											ticks: capacityTicks(ramTotal),
											times
										}),
										fraction: Option.isNone(usage.memory) ? undefined : ram / ramTotal,
										note: 'RAM',
										value: capacityFigure(ram)
									}),
								contextSection(h, directory, Option.none(), Option.none())
							)
						}
					}),
				lead: LogoTile(h, {symbol: 'server.rack'}),
				read: screen.historyRead,

				title: machine.name
			}) satisfies ColumnOptions<never>
	})
}
