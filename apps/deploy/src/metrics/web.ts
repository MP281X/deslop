import {Match, Array, Boolean, Function, Number, Option, pipe} from 'effect'

import {PERCENT} from '@deslop/components/chart'
import {colors} from '@deslop/components/styles'
import {timeFrameLabel} from '@deslop/runtime/shared/time'

import type {DeployScreen} from '#app'

import {RULERS, WorkloadMetric, summary, workloadSeries} from './screen.ts'
import {bandName} from './shared.ts'

import {ownerOf} from '#inventory/screen.ts'
import type {WebUi, WebHost} from '#inventory/web.ts'

// The machine's workload charts over the range, and its disk beside them.
export function machineCharts(host: WebHost, screen: DeployScreen, ui: WebUi) {
	if (screen.machine?.usage === undefined || screen.historyLoading) return []
	const usage = screen.machine.usage
	const names: NonNullable<DeployScreen['machine']>['workloadNames'] = screen.machine.workloadNames
	const selected = Option.getOrUndefined(ownerOf(screen.detail?.item))
	const label = timeFrameLabel(screen.range)
	return [
		...Array.map(WorkloadMetric.literals, metric => {
			const series = workloadSeries(usage, metric, selected)
			const title = `Machine ${Boolean.match(metric === 'cpu', {
				onFalse: Function.constant('Memory'),
				onTrue: Function.constant('CPU')
			})} · ${label}`
			const focused = selected !== undefined && Array.contains(series.bands, selected)
			return ui.stacked(host, {
				bins: series.bins,
				label: title,
				pointKey: `${screen.id}:${screen.range}:stacked:${metric}`,
				series: Array.map(series.bands, (id, index) => {
					const opacity = Boolean.match(id === 'system', {
						onFalse: () => 0.85 - (index * 0.55) / Number.max(1, series.bands.length - 2),
						onTrue: Function.constant(0.4)
					})
					return {
						color: pipe(
							Match.value(id),
							Match.when('system', Function.constant(colors.outline)),
							Match.when('other', Function.constant(colors.quiet)),
							Match.orElse(Function.constant(colors.accent.deploy))
						),
						focus: id === selected,
						id,
						label: bandName(id, names),
						opacity: Boolean.match(focused, {
							onFalse: Function.constant(opacity),
							onTrue: () => Boolean.match(id === selected, {onFalse: () => opacity * 0.4, onTrue: Function.constant(1)})
						})
					}
				}),
				summary: '0–100%',
				title,
				window: {
					duration: screen.duration,
					empty: Boolean.match(metric === 'cpu', {
						onFalse: Function.constant('No complete memory readings'),
						onTrue: Function.constant('Per-app CPU unavailable')
					}),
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
			pointKey: `${screen.id}:${screen.range}:Disk`,
			pointLabel: 'Disk',
			readings: screen.machine.diskReadings,
			restarts: [],
			ruler: RULERS[screen.range],
			summary: summary(screen.machine.diskReadings, screen.now, screen.duration),
			title: `Disk · ${label}`,
			unit: '%'
		})
	]
}
