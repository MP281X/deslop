import {Array, Duration, Function, Option, Order, pipe} from 'effect'

import {durationOf, noneFor, noneWithin, percentOf} from '@deslop/components/format'
import {Spark} from '@deslop/components/web/chart'
import {Block, BlockLabel, Readout} from '@deslop/components/web/detail'
import {Empty, Notice} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Chip} from '@deslop/components/web/status'
import {Cell, Table, TableRow, Text} from '@deslop/components/web/table'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import type {MetricSeries} from './contract.ts'
import type {AppSeries, ResourceSummary} from './mcp.ts'
import {bytesLabel} from './screen.ts'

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

function peakOf(points: MetricSeries) {
	return pipe(
		points,
		Array.getSomes,
		Array.match({
			onEmpty: () => Option.none<number>(),
			onNonEmpty: values => Option.some(Array.max(values, Order.Number))
		})
	)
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
			onNone: () => `${options.label}, not read`,
			onSome: value => `${options.label}, peak ${options.format(value)}`
		}),
		max: options.max,
		points: options.points,
		tall: options.tall
	})
}

// One machine resource over the window: its peak as the readout over its bars.
function band(h: WebHost, options: SeriesOptions) {
	return Block(h, {key: options.label, label: options.label}).children(
		BlockLabel(h, {label: options.label}),
		Readout(h, {
			context: Option.match(peakOf(options.points), {
				onNone: Function.constant('not read'),
				onSome: Function.constant('peak')
			}),
			value: Option.match(peakOf(options.points), {onNone: Function.constant('—'), onSome: options.format})
		}),
		spark(h, {...options, tall: true})
	)
}

// The read_resource_history result the model received: the machine's series as the web's resource blocks, an app's series as rows of sparks as in the web's list, else the ranked apps as a table.
export function resourcesView(h: WebHost, summary: ResourceSummary) {
	// Its 60 slots span the window it was read over.
	const window = durationOf(Duration.times(summary.stepSeconds, 60))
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
	const ranked = Table(h, {
		columns: [COLUMNS.name, COLUMNS.cpu, COLUMNS.memory],
		key: 'apps',
		label: `Apps by ${summary.sort === 'cpu' ? 'CPU' : 'RAM'} · ${window}`,
		rows: Array.map(summary.apps, app =>
			TableRow(h, {key: app.name}).children(
				Cell(h, COLUMNS.name, {name: true}).children(Text(h, {text: app.name})),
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
			onNone: () => [Array.isReadonlyArrayNonEmpty(summary.apps) ? ranked : unmatched],
			onSome: series =>
				pipe(
					series.apps,
					Option.getOrElse(Array.empty<AppSeries>),
					Array.match({
						onEmpty: () =>
							Option.isSome(summary.app)
								? [unmatched]
								: [
										band(h, {format: percentOf, label: `CPU · ${window}`, max: 100, points: series.cpuPct}),
										band(h, {format: percentOf, label: `RAM · ${window}`, max: 100, points: series.memoryPct}),
										band(h, {format: percentOf, label: `Disk used · ${window}`, max: 100, points: series.diskPct})
									],
						onNonEmpty: apps => [
							Table(h, {
								columns: [COLUMNS.name, COLUMNS.cpuSeries, COLUMNS.memorySeries],
								key: 'series',
								label: `Apps · ${window}`,
								rows: Array.map(apps, row =>
									TableRow(h, {key: row.name}).children(
										Cell(h, COLUMNS.name, {name: true}).children(Text(h, {text: row.name})),
										Cell(h, COLUMNS.cpuSeries).children(
											spark(h, {format: percentOf, label: `${row.name} CPU`, max: 100, points: row.cpuPct})
										),
										Cell(h, COLUMNS.memorySeries).children(
											spark(h, {format: megabytes, label: `${row.name} RAM`, max: memoryCapacity, points: row.mib})
										)
									)
								)
							})
						]
					})
				)
		})
	]
}

export const resourcesResource = layerMcpView({name: 'Deploy resources', tool: 'read_resource_history', uri: RESOURCES})
