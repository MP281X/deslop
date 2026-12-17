import {Array, DateTime, Duration, Function, Number, Option, Order, Predicate, pipe} from 'effect'

import {SLOTS, momentLabel} from '@deslop/components/board'
import {noneFor, noneWithin, percentOf, windowOf} from '@deslop/components/format'
import {Axis, Spark} from '@deslop/components/web/chart'
import {Block, BlockLabel, Readout, Section} from '@deslop/components/web/detail'
import {Empty, Notice} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Chip, Mark} from '@deslop/components/web/status'
import {Cell, Table, TableRow, Text} from '@deslop/components/web/table'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import type {MetricSeries} from './contract.ts'
import type {AppSeries, ResourceSummary} from './mcp.ts'
import {bytesLabel} from './screen.ts'

import {markOf, symbolOf} from '#inventory/screen.ts'
import {OUT_OF_DATE} from '#machine/screen.ts'

const COLUMNS = {
	cpu: {end: true, label: 'Avg CPU', width: 'max-content'},
	cpuSeries: {label: 'CPU', width: 'minmax(64px, 160px)'},
	memory: {end: true, label: 'Avg RAM', width: 'max-content'},
	memorySeries: {label: 'RAM', width: 'minmax(64px, 160px)'},
	name: {label: 'App', width: 'minmax(0, 1fr)'}
} as const

export const RESOURCES: AppUri = 'ui://deploy/resources'

function megabytes(mib: number) {
	return bytesLabel(mib * 1_048_576)
}

// A series' peak, none when nothing was read or every reading was zero, as the web's peakSlot reads it.
function peakOf(points: MetricSeries) {
	return pipe(
		points,
		Array.getSomes,
		Array.match({
			onEmpty: () => Option.none<number>(),
			onNonEmpty: values => Option.some(Array.max(values, Order.Number))
		}),
		Option.filter(value => value > 0)
	)
}

// What a series without a peak says: idle when it was read, as the web's blocks say.
function quietOf(points: MetricSeries) {
	return Array.some(points, Option.isSome) ? 'idle' : 'not read'
}

type SeriesOptions = {
	readonly format: (value: number) => string
	readonly label: string
	readonly max: number
	readonly points: MetricSeries
}

// A series on the capacity it is measured against, named by its peak.
function spark(h: WebHost, options: SeriesOptions & {readonly tall?: boolean}) {
	return Spark(h, {
		bars: options.tall,
		label: Option.match(peakOf(options.points), {
			onNone: () => `${options.label}, ${quietOf(options.points)}`,
			onSome: value => `${options.label}, peak ${options.format(value)}`
		}),
		max: options.max,
		points: options.points,
		tall: options.tall
	})
}

// An app's name after its mark, as the web's list draws it.
function appName(h: WebHost, name: string) {
	const mark = markOf(name, Option.none())
	return Cell(h, COLUMNS.name, {name: true}).children(
		Mark(h, {
			...(Predicate.isNotUndefined(mark) && {pale: mark.pale, pixel: mark.pixel, source: mark.source}),
			symbol: symbolOf(name)
		}),
		Text(h, {text: name})
	)
}

// When each of the window's slots began, as the web's resource blocks name them.
function slotsOf(summary: ResourceSummary) {
	const slot = Duration.toMillis(summary.stepSeconds)
	// The window ends at the history's time, whose slot is the board's last, as the server and the web count them.
	const board = {first: Number.increment(Math.ceil(DateTime.toEpochMillis(summary.from) / slot)), slot}
	// A window of a week or more names its slots by day.
	const range = pipe(summary.stepSeconds, Duration.times(SLOTS), Duration.isGreaterThanOrEqualTo(Duration.days(7)))
		? '7d'
		: '1h'
	return {
		moment: (index: number) => momentLabel(board, range, index),
		ticks: Array.map([0, SLOTS / 2, SLOTS], offset => momentLabel(board, range, Number.decrement(offset)))
	}
}

// One machine resource over the window: its peak and when, as the readout over its bars on the window's axis.
function band(h: WebHost, options: SeriesOptions & {readonly slots: ReturnType<typeof slotsOf>}) {
	const peak = peakOf(options.points)
	const at = Option.flatMap(peak, value => Array.findFirstIndex(options.points, Option.contains(value)))
	return Block(h, {key: options.label, label: options.label}).children(
		BlockLabel(h, {label: options.label}),
		Readout(h, {
			context: Option.match(at, {
				onNone: () => quietOf(options.points),
				onSome: index => `peak at ${options.slots.moment(index)}`
			}),
			value: Option.match(peak, {onNone: Function.constant('—'), onSome: options.format})
		}),
		spark(h, {...options, tall: true}),
		Axis(h, options.slots.ticks)
	)
}

// The read_resource_history result the model received: the machine's series as the web's resource blocks, an app's series as rows of sparks as in the web's list, else the ranked apps as a table.
export function resourcesView(h: WebHost, summary: ResourceSummary) {
	// Its 60 slots span the window it was read over.
	const window = windowOf(Duration.times(summary.stepSeconds, SLOTS))
	const slots = slotsOf(summary)
	const memoryCapacity = Option.match(summary.now, {
		onNone: Function.constant(0),
		onSome: now => now.memoryTotalGiB * 1024
	})
	const unmatched = Empty(h, {
		symbol: 'magnifyingglass',
		title: Option.match(summary.app, {
			onNone: () => noneWithin('readings', window),
			onSome: app => noneFor('apps', app)
		})
	})
	// The table says what it ranks, over what window and on which machine, as its heading.
	const rankedLabel = `Apps by ${summary.sort === 'cpu' ? 'CPU' : 'RAM'} · ${window}`
	const ranked = Table(h, {
		columns: [COLUMNS.name, COLUMNS.cpu, COLUMNS.memory],
		key: 'apps',
		label: rankedLabel,
		rows: Array.map(summary.apps, app =>
			TableRow(h, {key: app.name}).children(
				appName(h, app.name),
				Cell(h, COLUMNS.cpu).children(Option.match(app.cpu, {onNone: Function.constant('—'), onSome: percentOf})),
				Cell(h, COLUMNS.memory).children(megabytes(app.mib))
			)
		)
	})
	return [
		Option.match(summary.error, {
			onNone: Function.constUndefined,
			onSome: text => Notice(h, {text, tone: 'error'}).key('error')
		}),
		Option.isSome(summary.stale) && Chip(h, {label: OUT_OF_DATE, tone: 'warning'}),
		...Option.match(summary.series, {
			onNone: () => [
				Array.isReadonlyArrayNonEmpty(summary.apps)
					? Section(h, {
							body: ranked,
							flush: true,
							key: 'ranked',
							label: rankedLabel,
							trailing: Option.getOrUndefined(summary.host)
						})
					: unmatched
			],
			onSome: series =>
				pipe(
					series.apps,
					Option.getOrElse(Array.empty<AppSeries>),
					Array.match({
						onEmpty: () =>
							Option.isSome(summary.app)
								? [unmatched]
								: [
										band(h, {format: percentOf, label: `CPU · ${window}`, max: 100, points: series.cpuPct, slots}),
										band(h, {format: percentOf, label: `RAM · ${window}`, max: 100, points: series.memoryPct, slots}),
										band(h, {
											format: percentOf,
											label: `Disk used · ${window}`,
											max: 100,
											points: series.diskPct,
											slots
										})
									],
						onNonEmpty: apps => [
							Section(h, {
								body: Table(h, {
									columns: [COLUMNS.name, COLUMNS.cpuSeries, COLUMNS.memorySeries],
									key: 'series',
									label: `Apps · ${window}`,
									rows: Array.map(apps, row =>
										TableRow(h, {key: row.name}).children(
											appName(h, row.name),
											Cell(h, COLUMNS.cpuSeries).children(
												spark(h, {format: percentOf, label: `${row.name} CPU`, max: 100, points: row.cpuPct})
											),
											Cell(h, COLUMNS.memorySeries).children(
												spark(h, {format: megabytes, label: `${row.name} RAM`, max: memoryCapacity, points: row.mib})
											)
										)
									)
								}),
								flush: true,
								key: 'series',
								label: `Apps · ${window}`,
								trailing: Option.getOrUndefined(summary.host)
							})
						]
					})
				)
		})
	]
}

export const resourcesResource = layerMcpView({name: 'Deploy resources', tool: 'read_resource_history', uri: RESOURCES})
