import {Array, Boolean, Function, Option, String, pipe} from 'effect'

import {sectionRows} from '@deslop/components/components'
import type {PaneLeaf} from '@deslop/components/model'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import type {DeployScreen} from '#app'
import type {DeployUi} from '#view'

import {ownerOf} from '#inventory/screen.ts'
import type {MachineHistory} from '#metrics/contract.ts'
import {cpuPercentOf} from '#metrics/screen.ts'
import {historyChart, historyNotices, workloadCharts} from '#metrics/view.ts'

// A row of Details: a name, its value and, under the name, what the value covers.
export type Fact = {label: string; line?: string; value: string}

export type MachineHistoryOptions = {history: MachineHistory; name: string; range: TimeFrame}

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
	const machine = screen.machine
	if (machine === undefined) return undefined
	const diskReadings = machine.diskReadings
	const disk = ui.row(host, {
		active: false,
		item: {id: 'Disk', line: machine.disk, title: 'Disk used'},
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
		...pipe(
			ui.machineHistory,
			Option.fromUndefinedOr,
			Option.filter(() => screen.machineSelected),
			Option.match({
				onNone: () => {
					if (ui.machineTable !== undefined) return []
					return [
						...Option.toArray(Option.fromUndefinedOr(workerTiles(host, screen, ui))),
						...Array.flatMap(workloadCharts(host, screen, ui), (chart, index) => {
							if (index !== 0 || ui.rangeControl === undefined) return [chart]
							return [chart, ui.rangeControl(host)]
						}),
						...Boolean.match(screen.historyLoading || machine.usage === undefined, {
							onFalse: () => [historyChart(host, screen, ui, diskReadings, [], 'Disk')],
							onTrue: Array.empty<PaneLeaf<C>>
						})
					]
				},
				onSome: aligned => {
					if (screen.historyLoading) return [ui.skeleton(host)]
					if (machine.history === undefined) return []
					return [aligned(host, {history: machine.history, name: machine.name, range: screen.range})]
				}
			})
		),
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
