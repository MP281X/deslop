import {Array, Option} from 'effect'

import {rowList} from '@deslop/components/native/rows'
import type {Theme} from '@deslop/components/native/theme'
import {APP_TINTS, iphonePalettes} from '@deslop/components/tokens'

import type {DeployScreen} from '#app'

import {appSections, noticeSection} from '#home/iphone.ts'
import {LoadChart} from '#load/iphone.ts'
import type {Overview} from '#overview/screen.ts'

// The machine: how many need the person, its three measures over the span, and where nothing stands beside it, every app under them.
export function machinePage(screen: DeployScreen, theme: Theme, overview: Overview) {
	return rowList<never>({
		accent: APP_TINTS.deploy[theme.scheme],
		choose: screen.rowAct,
		key: 'item',
		lead: {line: Option.getOrUndefined(overview.line), lineTone: 'error', title: overview.title},
		open: screen.chosen,
		place: overview.id,
		refresh: screen.retry,
		sections: [
			...noticeSection(screen),
			...Array.map(overview.machine, (chart, index) => ({
				// The three share one screen, the first leading.
				content: LoadChart(chart, {
					height: [128, 96, 80][index] ?? 80,
					restartColor: iphonePalettes[theme.scheme].error
				}),
				id: chart.title
			})),
			...Array.map(appSections(overview), section => ({...section, shown: 'narrow' as const}))
		],
		theme
	})
}
