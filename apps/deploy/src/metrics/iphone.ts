import type {Native} from '@effect/ui-native'

import {Array, Function, Match, Number, Option, pipe} from 'effect'
import type {DateTime} from 'effect'

import type {View} from 'effect/ui'

import {PERCENT} from '@deslop/components/chart'
import type {ReadingOptions} from '@deslop/components/chart'
import {sectionRows} from '@deslop/components/components'
import type {Components} from '@deslop/components/components'
import type {PaneLeaf, Press, SheetOptions} from '@deslop/components/model'
import {colors} from '@deslop/components/styles'
import {TIME_FRAME_LABELS} from '@deslop/runtime/shared/time'

import type {DeployScreen} from '#app'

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
	processHistory: (host: PhoneHost, options: ProcessHistoryOptions) => PhoneLeaf
	rangeControl: (host: PhoneHost) => PhoneLeaf
	site: (host: PhoneHost, site: SiteRow, open: (url: string) => Press) => PhoneLeaf
}

// A titled group of rows, omitted when empty.
export const phoneSection = sectionRows<PhoneHost, PhoneLeaf, View.Content<never>>

export function historyChart(
	host: PhoneHost,
	screen: DeployScreen,
	ui: PhoneUi,
	readings: readonly ReadingOptions[],
	restarts: readonly DateTime.Utc[],
	metric = 'CPU'
) {
	if (screen.historyLoading) return ui.skeleton(host)
	const label = TIME_FRAME_LABELS[screen.range]
	const disk = metric === 'Disk'
	return ui.history(host, {
		duration: screen.duration,
		empty: disk ? `No disk readings in the ${label}` : `No CPU readings in the ${label}`,
		...(disk && {max: PERCENT}),
		now: screen.now,
		pointKey: `${Option.getOrElse(screen.id, Function.constant(''))}:${screen.range}:${metric}`,
		pointLabel: metric,
		readings,
		restarts,
		ruler: RULERS[screen.range],
		summary: summary(readings, screen.now, screen.duration),
		title: `${metric} · ${label}`,
		unit: '%'
	})
}

export function workloadCharts(host: PhoneHost, screen: DeployScreen, ui: PhoneUi) {
	if (screen.historyLoading) return [ui.skeleton(host)]
	return pipe(
		screen.machine,
		Option.flatMap(machine => Option.map(machine.usage, usage => ({names: machine.workloadNames, usage}))),
		Option.match({
			onNone: Array.empty,
			onSome: found =>
				Array.map(WorkloadMetric.literals, metric => {
					const series = workloadSeries(found.usage, metric, Option.none())

					const title = `Machine ${metric === 'cpu' ? 'CPU' : 'Memory'} · ${TIME_FRAME_LABELS[screen.range]}`
					return ui.stacked(host, {
						bins: series.bins,
						label: title,
						pointKey: `${Option.getOrElse(screen.id, Function.constant(''))}:${screen.range}:stacked:${metric}`,
						series: Array.map(series.bands, (id, index) => ({
							color: pipe(
								Match.value(id),
								Match.when('system', Function.constant(colors.outline)),
								Match.when('other', Function.constant(colors.quiet)),
								Match.orElse(Function.constant(colors.accent.deploy))
							),
							focus: false,
							id,
							label: bandName(id, found.names),
							opacity: id === 'system' ? 0.4 : 0.85 - (index * 0.55) / Number.max(1, series.bands.length - 2)
						})),
						summary: '0–100%',
						title,
						window: {
							duration: screen.duration,
							empty: metric === 'cpu' ? 'Per-app CPU unavailable' : 'No complete memory readings',
							now: screen.now,
							ruler: RULERS[screen.range]
						}
					})
				})
		})
	)
}

export function historyNotices(host: PhoneHost, screen: DeployScreen, ui: PhoneUi) {
	if (screen.historyStatus === undefined || screen.historyStatus.retry) return []
	return [ui.notice(host, screen.historyStatus.text, Option.none())]
}
