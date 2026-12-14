import {Array, Function, Number, Option, Order, Predicate, Record, Struct, pipe} from 'effect'

import type {View} from 'effect/ui'

import {momentLabel} from '@deslop/components/board'
import {capacityTicks, roundScale, scaleTicks} from '@deslop/components/chart'
import {capacityFigure, countFormat, fractionFormat, rangeLabel} from '@deslop/components/format'
import type {Figure} from '@deslop/components/format'
import {accountMenu, signOutChoice} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import type {RowLink} from '@deslop/components/web/menu'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {LinePlot} from '@deslop/components/web/plot'
import {Row} from '@deslop/components/web/row'
import {list, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'

import type {DeployScreen} from '#app'

import {MACHINE, boardOfHistory} from './screen.ts'
import type {Board, HistoryNotice, Moment} from './screen.ts'

import type {AppId, ItemId} from '#inventory/contract.ts'
import {MACHINE_MARK} from '#inventory/screen.ts'
import {markView} from '#inventory/web.ts'

// A history problem: red with Retry when asking again can help, else amber.
function noticeRow(h: WebHost, screen: DeployScreen, id: string, notice: HistoryNotice) {
	return Row.Root(h, {key: id}).children(
		Row.Content(h).children(Row.Title(h, {text: notice.line, tone: notice.retry ? 'error' : 'warning'})),
		notice.retry && screen.retry(Row.Action(h, {prominent: true}), 'click').children('Retry')
	)
}

// The machine's history notice in its own section.
export function noticeSection(h: WebHost, screen: DeployScreen, key: string, notice: Option.Option<HistoryNotice>) {
	return Option.getOrUndefined(Option.map(notice, found => section(h, key, '', noticeRow(h, screen, key, found))))
}

// Why a section's history may be missing, with Retry, in the section it belongs to.
export function problemRow(h: WebHost, screen: DeployScreen, id: string, problem: Option.Option<string>) {
	return Option.getOrUndefined(Option.map(problem, line => noticeRow(h, screen, id, {line, retry: true})))
}

// The history over the range drawn, as 60 slots every chart shares.
export function historyBoard(screen: DeployScreen) {
	return pipe(
		screen.machine,
		Option.flatMap(Struct.get('history')),
		Option.map(history => boardOfHistory(history, screen.historyRange))
	)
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
		link: Predicate.isUndefined(href)
			? undefined
			: {href, open: (link: ReturnType<typeof RowLink<never>>) => screen.selection.select(link, ROW_OPEN, id)}
	} as const
}

// One reading over the range as a line, time along the foot from the range's start through its middle to now.
export function rangePlot(
	h: WebHost,
	screen: DeployScreen,
	board: Board,
	options: {
		readonly label: string
		readonly read: (moment: Moment) => Option.Option<number>
		readonly tickLabel: (value: number) => string
		readonly ticks: readonly number[]
	}
) {
	return LinePlot(h, {
		label: `${options.label}, last ${rangeLabel(screen.historyRange)}`,
		points: Array.map(board.moments, Option.flatMap(options.read)),
		tickLabel: options.tickLabel,
		ticks: options.ticks,
		times: [
			momentLabel(board, screen.historyRange, 0),
			momentLabel(board, screen.historyRange, board.moments.length / 2),
			'now'
		]
	})
}

// A metric: its name and a quiet fact on one baseline, its figure at the end, then its chart.
export function metric(
	h: WebHost,
	options: {
		readonly chart: View.Input<never>
		readonly figure: Option.Option<Figure>
		readonly key: string
		readonly note: string
		readonly title: string
	}
) {
	return h.div
		.key(options.key)
		.class('deploy-metric')
		.children(
			h.div
				.class('deploy-metric-head')
				.children(
					h.h2.children(options.title),
					h.span.class('deploy-quiet').children(options.note),
					Option.getOrUndefined(
						Option.map(options.figure, figure => Row.Figure(h, figure).class('deploy-metric-figure'))
					)
				),
			options.chart
		)
}

// The machine's page: its CPU, RAM and disk over the range on stacked charts that share their edges, then its load.
export function machinePage(h: WebHost, screen: DeployScreen) {
	return Option.match(screen.machine, {
		onNone: () => ({content: Function.constUndefined, read: screen.inventoryRead, title: ''}),
		onSome: machine => {
			const board = historyBoard(screen)
			const ramTotal = machine.memoryTotal / 1e9
			const diskTotal = machine.diskTotal / 1e9
			return {
				content: () =>
					list(h, {
						key: MACHINE,
						rows: [
							metric(h, {
								chart: Option.getOrUndefined(
									Option.map(board, found =>
										rangePlot(h, screen, found, {
											label: 'CPU',
											read: Struct.get('cpu'),
											tickLabel: value => countFormat.format(value),
											ticks: [0, 50, 100]
										})
									)
								),
								figure: machine.usage.cpu,
								key: 'cpu',
								// The range the CPU moved through.
								note: pipe(
									board,
									Option.match({
										onNone: () => Array.empty<number>(),
										onSome: found => Array.getSomes(Array.map(found.moments, Option.flatMap(Struct.get('cpu'))))
									}),
									Array.match({
										onEmpty: Function.constant(''),
										onNonEmpty: found =>
											`${fractionFormat.format(Array.min(found, Order.Number))}–${fractionFormat.format(Array.max(found, Order.Number))} %`
									})
								),
								title: 'CPU'
							}),
							metric(h, {
								chart: pipe(
									board,
									Option.filter(() => ramTotal > 0),
									Option.map(found =>
										rangePlot(h, screen, found, {
											label: 'RAM in GB',
											read: moment => Option.map(moment.memory, bytes => bytes / 1e9),
											tickLabel: value => fractionFormat.format(value),
											ticks: capacityTicks(ramTotal)
										})
									),
									Option.getOrUndefined
								),
								figure: machine.usage.memory,
								key: 'ram',
								note: ramTotal > 0 ? `of ${fractionFormat.format(ramTotal)} GB` : '',
								title: 'RAM'
							}),
							metric(h, {
								chart: pipe(
									board,
									Option.filter(() => diskTotal > 0),
									Option.map(found =>
										rangePlot(h, screen, found, {
											label: 'Disk in GB',
											read: moment => Option.map(moment.disk, bytes => bytes / 1e9),
											tickLabel: value => countFormat.format(value),
											ticks: capacityTicks(diskTotal)
										})
									),
									Option.getOrUndefined
								),
								figure: Option.map(machine.diskUsed, bytes => capacityFigure(bytes / 1e9)),
								key: 'disk',
								note: diskTotal > 0 ? `of ${countFormat.format(diskTotal)} GB` : '',
								title: 'Disk'
							}),
							noticeSection(h, screen, 'history', screen.historyNotice),
							...Option.toArray(
								Option.map(screen.load, values =>
									h.dl
										.key('facts')
										.class('deploy-facts')
										.children(
											h.dt.children('Load'),
											h.dd.children(
												...Array.flatMap(values, (value, index) => [
													index > 0 && h.span.class('deploy-quiet').attr('aria-hidden', 'true').children('·'),
													h.span.children(value)
												]),
												h.span.class('deploy-quiet').children('over 1, 5 and 15 min')
											)
										)
								)
							)
						]
					}),
				lead: markView(h, MACHINE_MARK),
				read: screen.historyRead,
				subtitle: `Last ${rangeLabel(screen.historyRange)}`,
				title: machine.name
			} satisfies ColumnOptions<never>
		}
	})
}

// A service's memory over the range in MB, on a round scale over its own peak.
export function memoryPlot(h: WebHost, screen: DeployScreen, board: Board, id: AppId) {
	const peak = pipe(
		board.moments,
		Array.flatMap(moment =>
			pipe(
				moment,
				Option.flatMap(found => Record.get(found.apps, id)),
				Option.map(Struct.get('memory')),
				Option.toArray
			)
		),
		Array.reduce(0, Number.max)
	)
	return rangePlot(h, screen, board, {
		label: 'RAM in MB',
		read: moment =>
			pipe(
				moment.apps,
				Record.get(id),
				Option.map(app => app.memory / 1e6)
			),
		tickLabel: value => countFormat.format(value),
		ticks: scaleTicks(roundScale(peak / 1e6))
	})
}
