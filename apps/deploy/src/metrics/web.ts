import {Match, Array, Function, Number, Option, pipe} from 'effect'

import {PERCENT} from '@deslop/components/chart'
import {colors} from '@deslop/components/styles'
import {TIME_FRAME_LABELS} from '@deslop/runtime/shared/time'

import type {DeployScreen} from '#app'

import {RULERS, WorkloadMetric, summary, workloadSeries} from './screen.ts'
import {bandName} from './shared.ts'

import {ownerOf} from '#inventory/screen.ts'
import type {WebUi, WebHost} from '#inventory/web.ts'

// The machine's workload charts over the range, and its disk beside them.
export function machineCharts(host: WebHost, screen: DeployScreen, ui: WebUi) {
	if (screen.historyLoading) return []
	const selected = Option.flatMap(Option.fromUndefinedOr(screen.detail), app => ownerOf(app.item))
	const label = TIME_FRAME_LABELS[screen.range]
	return pipe(
		screen.machine,
		Option.flatMap(machine => Option.map(machine.usage, usage => ({machine, usage}))),
		Option.match({
			onNone: Array.empty,
			onSome: found => [
				...Array.map(WorkloadMetric.literals, metric => {
					const series = workloadSeries(found.usage, metric, selected)
					const title = `Machine ${metric === 'cpu' ? 'CPU' : 'Memory'} · ${label}`
					const focused = Option.exists(selected, app => Array.contains(series.bands, app))
					return ui.stacked(host, {
						bins: series.bins,
						label: title,
						pointKey: `${Option.getOrElse(screen.id, Function.constant(''))}:${screen.range}:stacked:${metric}`,
						series: Array.map(series.bands, (id, index) => {
							const opacity = id === 'system' ? 0.4 : 0.85 - (index * 0.55) / Number.max(1, series.bands.length - 2)
							const picked = Option.contains(selected, id) ? 1 : opacity * 0.4
							return {
								color: pipe(
									Match.value(id),
									Match.when('system', Function.constant(colors.outline)),
									Match.when('other', Function.constant(colors.quiet)),
									Match.orElse(Function.constant(colors.accent.deploy))
								),
								focus: Option.contains(selected, id),
								id,
								label: bandName(id, found.machine.workloadNames),
								opacity: focused ? picked : opacity
							}
						}),
						summary: '0–100%',
						title,
						window: {
							duration: screen.duration,
							empty: metric === 'cpu' ? 'Per-app CPU unavailable' : 'No complete memory readings',
							now: screen.now,
							ruler: RULERS[screen.range]
						}
					})
				}),
				ui.history(host, {
					duration: screen.duration,
					empty: `No disk readings in the ${label}`,
					max: PERCENT,
					now: screen.now,
					pointKey: `${Option.getOrElse(screen.id, Function.constant(''))}:${screen.range}:Disk`,
					pointLabel: 'Disk',
					readings: found.machine.diskReadings,
					restarts: [],
					ruler: RULERS[screen.range],
					summary: summary(found.machine.diskReadings, screen.now, screen.duration),
					title: `Disk · ${label}`,
					unit: '%'
				})
			]
		})
	)
}
