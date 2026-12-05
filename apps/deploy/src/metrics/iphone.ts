import type {Native} from '@effect/ui-native'

import {Match, Array, Boolean, Function, Number, pipe} from 'effect'
import type {DateTime} from 'effect'

import type {View} from 'effect/ui'

import {PERCENT} from '@deslop/components/chart'
import type {Reading} from '@deslop/components/chart'
import {sectionRows} from '@deslop/components/components'
import type {Components} from '@deslop/components/components'
import type {PaneLeaf, Press, SheetOptions} from '@deslop/components/model'
import {colors} from '@deslop/components/styles'
import {timeFrameLabel} from '@deslop/runtime/shared/time'

import type {DeployScreen} from '#app'

import type {AppId} from '#inventory/contract.ts'
import type {MachineHistoryOptions} from '#machine/screen.ts'
import {RULERS, WorkloadMetric, summary, workloadSeries} from '#metrics/screen.ts'
import {bandName} from '#metrics/shared.ts'
import type {ProcessHistoryOptions} from '#processes/screen.ts'

export type PhoneHost = Native.H<never>
export type PhoneLeaf = PaneLeaf<Native.NoTextInput<never>>
export type SiteRow = NonNullable<DeployScreen['detail']>['exposures'][number]
export type SheetCommon = {
	readonly dismiss: DeployScreen['dismiss']
	readonly label: string
	readonly open: true
	readonly pending: boolean
	readonly toolbar: SheetOptions<PhoneLeaf>['toolbar']
}

// What the iPhone draws with: the shared drawings and the screens only it has.
export type PhoneUi = Components<PhoneHost, PhoneLeaf, View.Content<never>> & {
	machineHistory: (host: PhoneHost, options: MachineHistoryOptions) => PhoneLeaf
	processHistory?: (host: PhoneHost, options: ProcessHistoryOptions) => PhoneLeaf
	rangeControl: (host: PhoneHost) => PhoneLeaf
	site: (host: PhoneHost, site: SiteRow, open: (url: string) => Press) => PhoneLeaf
}

// A titled group of rows, omitted when empty.
export const phoneSection = sectionRows<PhoneHost, PhoneLeaf, View.Content<never>>

export function historyChart(
	host: PhoneHost,
	screen: DeployScreen,
	ui: PhoneUi,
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

export function workloadCharts(host: PhoneHost, screen: DeployScreen, ui: PhoneUi, selected?: AppId) {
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
					onTrue: Function.constant('Per-app CPU unavailable')
				}),
				now: screen.now,
				ruler: RULERS[screen.range]
			}
		})
	})
}

export function historyNotices(host: PhoneHost, screen: DeployScreen, ui: PhoneUi) {
	if (screen.historyStatus === undefined || screen.historyStatus.retry) return []
	return [ui.notice(host, screen.historyStatus.text)]
}
