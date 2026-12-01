import {Array, Option, String, pipe} from 'effect'

import {sectionRows} from '@deslop/components/components'

import type {DeployScreen} from '#app'
import type {DeployUi} from '#view'

import {historyChart, historyNotices} from '#metrics/view.ts'

// A row of Details: a name, its value and, under the name, what the value covers.
export type Fact = {label: string; line?: string; value: string}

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

export function overview<H, C, S>(host: H, screen: DeployScreen, ui: DeployUi<H, C, S>) {
	if (screen.machine === undefined) return undefined
	const facts: readonly Fact[] = [{label: 'Disk', value: screen.machine.disk}, ...load('Load', screen.load)]
	return [
		...Option.toArray(Option.fromUndefinedOr(workerTiles(host, screen, ui))),
		historyChart(host, screen, ui, screen.machine.readings, []),
		...historyNotices(host, screen, ui),
		...sectionRows(
			host,
			ui,
			'details',
			'Details',
			Array.map(facts, entry =>
				ui.row(host, {
					active: false,
					item: {id: entry.label, line: entry.line ?? '', title: entry.label, trailing: entry.value}
				})
			)
		)
	]
}
