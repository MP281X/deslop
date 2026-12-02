import {Array, Boolean, Function, Option, String, pipe} from 'effect'

import {sectionRows} from '@deslop/components/components'

import type {DeployScreen} from '#app'
import type {DeployUi} from '#view'

import {ownerOf} from '#inventory/screen.ts'
import {cpuPercentOf} from '#metrics/screen.ts'
import {historyChart, historyNotices, workloadCharts} from '#metrics/view.ts'

// A row of Details: a name, its value and, under the name, what the value covers.
export type Fact = {label: string; line?: string; value: string}

// The load averages as a fact, its windows on the line under the name so a narrow row keeps both.
export function load(label: string, value?: string): readonly Fact[] {
	if (value === undefined) return []
	return [{label, line: '1m / 5m / 15m', value}]
}

export function workerTiles<H, C, S>(host: H, screen: DeployScreen, ui: DeployUi<H, C, S>) {
	if (screen.machine === undefined) return undefined
	return ui.view(host, {style: {display: 'flex', flexDirection: 'row', flexWrap: 'wrap', gap: 12}}, [
		ui.numberTile(host, {
			label: 'CPU',
			trend: {duration: screen.duration, hue: 'deploy', now: screen.now, readings: screen.machine.readings},
			unit: '%',
			value: Option.getOrUndefined(
				pipe(
					screen.machine.cpu,
					Option.liftPredicate(value => value !== '—'),
					Option.map(String.slice(0, -1))
				)
			)
		}),
		ui.numberTile(host, {
			label: 'Memory',
			line: Option.getOrUndefined(
				Option.map(Option.fromUndefinedOr(screen.workerMemory), memory => `of ${memory.total} GiB`)
			),
			progress: screen.workerMemory?.progress,
			unit: 'GiB',
			value: screen.workerMemory?.used
		})
	])
}

export function machineCharts<H, C, S>(host: H, screen: DeployScreen, ui: DeployUi<H, C, S>) {
	if (screen.machine?.usage === undefined || screen.historyLoading) return []
	return [
		...workloadCharts(host, screen, ui, Option.getOrUndefined(ownerOf(screen.detail?.item))),
		historyChart(host, screen, ui, screen.machine.diskReadings, [], 'Disk')
	]
}

export function overview<H, C, S>(host: H, screen: DeployScreen, ui: DeployUi<H, C, S>) {
	if (screen.machine === undefined) return undefined
	const diskReadings: NonNullable<DeployScreen['machine']>['diskReadings'] = screen.machine.diskReadings
	const disk = ui.row(host, {
		active: false,
		item: {id: 'Disk', line: screen.machine.disk, title: 'Disk used'},
		trailing: ui.metric(host, {
			trend: {duration: screen.duration, hue: 'deploy', now: screen.now, readings: diskReadings},
			value: pipe(
				diskReadings,
				Array.last,
				Option.flatMap(reading => reading.value),
				Option.match({onNone: Function.constant('—'), onSome: cpuPercentOf})
			),
			wide: true
		})
	})
	return [
		...Boolean.match(ui.machineTable === undefined, {
			onFalse: () => [],
			onTrue: () => [
				...Option.toArray(Option.fromUndefinedOr(workerTiles(host, screen, ui))),
				...Array.flatMap(workloadCharts(host, screen, ui), (chart, index) => {
					if (index !== 0 || ui.rangeControl === undefined) return [chart]
					return [chart, ui.rangeControl(host)]
				}),
				...Boolean.match(screen.historyLoading || screen.machine?.usage === undefined, {
					onFalse: () => [historyChart(host, screen, ui, diskReadings, [], 'Disk')],
					onTrue: () => []
				})
			]
		}),
		...historyNotices(host, screen, ui),
		...sectionRows(host, ui, 'details', 'Details', [
			disk,
			...Array.map(load('Load', screen.load), entry =>
				ui.row(host, {
					active: false,
					item: {id: entry.label, line: entry.line ?? '', title: entry.label, trailing: entry.value}
				})
			)
		])
	]
}
