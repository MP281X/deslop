import {pipe, Match, Array, Boolean, Function, Number} from 'effect'
import type {DateTime} from 'effect'

import {PERCENT, ruler} from '@deslop/components/chart'
import type {Reading} from '@deslop/components/chart'
import {colors} from '@deslop/components/styles'
import {timeFrameLabel} from '@deslop/runtime/shared/time'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import type {DeployScreen} from '#app'
import type {DeployUi} from '#view'

import type {AppId} from '#inventory/contract.ts'
import {WorkloadMetric, summary, workloadSeries} from '#metrics/screen.ts'
import {bandName} from '#metrics/shared.ts'

const RULERS: Record<TimeFrame, readonly string[]> = {
	'1h': ruler,
	'7d': ['−7d', '−5.25d', '−3.5d', '−1.75d', 'now'],
	'10m': ['−10m', '−7.5m', '−5m', '−2.5m', 'now'],
	'24h': ['−24h', '−18h', '−12h', '−6h', 'now'],
	'30d': ['−30d', '−22.5d', '−15d', '−7.5d', 'now']
}

export function historyChart<H, C, S>(
	host: H,
	screen: DeployScreen,
	ui: DeployUi<H, C, S>,
	readings: readonly Reading[],
	restarts: readonly DateTime.Utc[],
	metric = 'CPU'
) {
	if (screen.historyLoading) return ui.skeleton(host)
	const label = timeFrameLabel(screen.range)
	const disk = metric === 'Disk'
	return ui.history(host, {
		duration: screen.duration,
		empty: Boolean.match(disk, {
			onFalse: () => `No CPU readings in the ${label}`,
			onTrue: () => `No disk readings in the ${label}`
		}),
		...(disk && {max: PERCENT}),
		now: screen.now,
		pointKey: `${screen.id}:${screen.range}:${metric}`,
		pointLabel: metric,
		readings,
		restarts,
		ruler: RULERS[screen.range],
		summary: summary(readings, screen.now, screen.duration),
		title: `${metric} · ${label}`,
		unit: '%'
	})
}

export function workloadCharts<H, C, S>(host: H, screen: DeployScreen, ui: DeployUi<H, C, S>, selected?: AppId) {
	if (screen.historyLoading) return [ui.skeleton(host)]
	const machine = screen.machine
	if (machine?.usage === undefined) return []
	const usage = machine.usage
	return Array.map(WorkloadMetric.literals, metric => {
		const series = workloadSeries(usage, metric, selected)

		const title = `Machine ${Boolean.match(metric === 'cpu', {
			onFalse: Function.constant('Memory'),
			onTrue: Function.constant('CPU')
		})} · ${timeFrameLabel(screen.range)}`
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
					label: bandName(id, machine.workloadNames),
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
					onTrue: Function.constant('No complete CPU readings')
				}),
				now: screen.now,
				ruler: RULERS[screen.range]
			}
		})
	})
}

export function historyNotices<H, C, S>(host: H, screen: DeployScreen, ui: DeployUi<H, C, S>) {
	if (screen.historyStatus === undefined || screen.historyStatus.retry) return []
	return [ui.notice(host, screen.historyStatus.text)]
}
