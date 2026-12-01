import type {DateTime} from 'effect'

import {ruler} from '@deslop/components/chart'
import type {Reading} from '@deslop/components/chart'
import {timeFrameLabel} from '@deslop/runtime/shared/time'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import type {DeployScreen} from '#app'
import type {DeployUi} from '#view'

import {summary} from '#metrics/screen.ts'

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
	restarts: readonly DateTime.Utc[]
) {
	if (screen.historyLoading) return ui.skeleton(host)
	const label = timeFrameLabel(screen.range)
	return ui.history(host, {
		duration: screen.duration,
		empty: `No CPU readings in the ${label}`,
		now: screen.now,
		pointKey: `${screen.id}:${screen.range}`,
		pointLabel: 'CPU',
		readings,
		restarts,
		ruler: RULERS[screen.range],
		summary: summary(readings, screen.now, screen.duration),
		title: `CPU · ${label}`,
		unit: '%'
	})
}

export function historyNotices<H, C, S>(host: H, screen: DeployScreen, ui: DeployUi<H, C, S>) {
	if (screen.historyStatus === undefined || screen.historyStatus.retry) return []
	return [ui.notice(host, screen.historyStatus.text)]
}
