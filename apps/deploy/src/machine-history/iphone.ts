import type {Native} from '@effect/ui-native'

import {Array, Function, Option, String, pipe} from 'effect'

import {Timeline} from '@deslop/components/native/chart'
import {NATIVE_STYLES} from '@deslop/components/native/theme'
import {slotPlot, slotTicks} from '@deslop/components/slots'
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
	const styles = NATIVE_STYLES[scheme]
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
	return Option.getOrUndefined(
		Option.map(screen.machine, machine =>
			ui.view(host, {style: {display: 'flex', flexDirection: 'row', flexWrap: 'wrap', gap: 12}}, [
				ui.numberTile(host, {
					label: 'CPU',
					trend: {duration: screen.duration, hue: 'deploy', now: screen.now, readings: machine.readings},
					unit: '%',
					value: Option.getOrUndefined(
						pipe(
							machine.cpu,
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
		)
	)
}

// The machine's charts: its own history when it is picked, else its workloads' charts and the disk's.
function overviewCharts(
	host: PhoneHost,
	screen: DeployScreen,
	ui: PhoneUi,
	machine: Option.Option.Value<DeployScreen['machine']>
) {
	if (screen.machineSelected) {
		if (screen.historyLoading) return [ui.skeleton(host)]
		return Option.match(machine.history, {
			onNone: Array.empty,
			onSome: history => [ui.machineHistory(host, {history, name: machine.name, range: screen.range})]
		})
	}
	return [
		...Option.toArray(Option.fromUndefinedOr(workerTiles(host, screen, ui))),
		...Array.flatMap(workloadCharts(host, screen, ui), (chart, index) => {
			if (index !== 0) return [chart]
			return [chart, ui.rangeControl(host)]
		}),
		...(screen.historyLoading || Option.isNone(machine.usage)
			? []
			: [historyChart(host, screen, ui, machine.diskReadings, [], 'Disk')])
	]
}

// The machine's page: its history, the problems the sources report and its details.
export function overview(host: PhoneHost, screen: DeployScreen, ui: PhoneUi) {
	return Option.getOrUndefined(
		Option.map(screen.machine, machine => [
			...overviewCharts(host, screen, ui, machine),
			...historyNotices(host, screen, ui),
			...phoneSection(host, ui, 'details', 'Details', [
				ui.row(host, {
					active: false,
					item: {
						id: 'Disk',
						line: machine.disk,
						overline: Option.none(),
						problem: Option.none(),
						summary: Option.none(),
						title: 'Disk used',
						trailing: Option.none()
					},
					trailing: ui.metric(host, {
						trend: {duration: screen.duration, hue: 'deploy', now: screen.now, readings: machine.diskReadings},
						value: pipe(
							machine.diskReadings,
							Array.last,
							Option.flatMap(reading => reading.value),
							Option.match({onNone: Function.constant('—'), onSome: cpuPercentOf})
						),
						wide: true
					})
				}),
				...Array.map(load('Load', screen.load), entry =>
					ui.row(host, {
						active: false,
						item: {
							id: entry.label,
							line: Option.getOrElse(entry.line, Function.constant('')),
							overline: Option.none(),
							problem: Option.none(),
							summary: Option.none(),
							title: entry.label,
							trailing: Option.some(entry.value)
						}
					})
				)
			])
		])
	)
}
