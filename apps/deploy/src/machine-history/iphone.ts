import type {Native} from '@effect/ui-native'

import {Array, Function, Option, String, pipe} from 'effect'

import {slotPlot, slotTicks} from '@deslop/components/chart'
import {Timeline} from '@deslop/components/native/chart'
import {nativeStyles} from '@deslop/components/native/theme'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {DeployScreen} from '#app'

import {load} from '#machine/screen.ts'
import type {MachineHistoryOptions} from '#machine/screen.ts'
import {machineHistory} from '#machine/shared.ts'
import {historyChart, historyNotices, phoneSection, workloadCharts} from '#metrics/iphone.ts'
import type {PhoneHost, PhoneUi} from '#metrics/iphone.ts'
import {RULERS, cpuPercentOf} from '#metrics/screen.ts'

export function MachineChart<M>(h: Native.H<M>, options: MachineHistoryOptions, scheme: Scheme) {
	const plot = machineHistory(options.history, options.range)
	const styles = nativeStyles(scheme)
	if (plot.latest === undefined) {
		return h.view.style({gap: 10}).children(
			h.text
				.style({...styles.heading, flexShrink: 1})
				.prop('numberOfLines', 1)
				.children(options.name),
			h.text.style(styles.line).children('No readings in this range')
		)
	}
	return h.view.style({gap: 16}).children(
		h.text
			.style({...styles.heading, flexShrink: 1})
			.prop('numberOfLines', 1)
			.children(options.name),
		Array.map(plot.series, track =>
			Timeline(h, {
				caption: `0–${track.high}%`,
				key: `${options.range}:${track.label}`,
				plot: {
					...slotPlot(
						Array.map(track.points, point => ({
							at: point.at,
							from: point.from,
							parts: [{color: palettes[scheme].accent.deploy, value: point.value}],
							text: cpuPercentOf(point.value)
						})),
						plot.start,
						plot.end,
						track.high
					),
					restarts: [],
					ticks: slotTicks(RULERS[options.range])
				},
				title: track.label
			})
		)
	)
}

// The worker's tiles: its CPU and memory over the range's trend, where the machine has no chart of its own.
export function workerTiles(host: PhoneHost, screen: DeployScreen, ui: PhoneUi) {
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

// The machine's charts: its own history when it is picked, else its workloads' charts and the disk's.
export function overviewCharts(
	host: PhoneHost,
	screen: DeployScreen,
	ui: PhoneUi,
	machine: NonNullable<DeployScreen['machine']>
) {
	if (screen.machineSelected) {
		if (screen.historyLoading) return [ui.skeleton(host)]
		if (machine.history === undefined) return []
		return [ui.machineHistory(host, {history: machine.history, name: machine.name, range: screen.range})]
	}
	return [
		...Option.toArray(Option.fromUndefinedOr(workerTiles(host, screen, ui))),
		...Array.flatMap(workloadCharts(host, screen, ui), (chart, index) => {
			if (index !== 0) return [chart]
			return [chart, ui.rangeControl(host)]
		}),
		...(screen.historyLoading || machine.usage === undefined
			? []
			: [historyChart(host, screen, ui, machine.diskReadings, [], 'Disk')])
	]
}

// The machine's page: its history, the problems the sources report and its details.
export function overview(host: PhoneHost, screen: DeployScreen, ui: PhoneUi) {
	if (screen.machine === undefined) return undefined
	const disk = ui.row(host, {
		active: false,
		item: {id: 'Disk', line: screen.machine.disk, title: 'Disk used'},
		trailing: ui.metric(host, {
			trend: {duration: screen.duration, hue: 'deploy', now: screen.now, readings: screen.machine.diskReadings},
			value: pipe(
				screen.machine.diskReadings,
				Array.last,
				Option.flatMap(reading => reading.value),
				Option.match({onNone: Function.constant('—'), onSome: cpuPercentOf})
			),
			wide: true
		})
	})
	return [
		...overviewCharts(host, screen, ui, screen.machine),
		...historyNotices(host, screen, ui),
		...phoneSection(host, ui, 'details', 'Details', [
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
