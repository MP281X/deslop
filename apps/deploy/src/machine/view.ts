import {Array} from 'effect'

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

export function overview<H, C, S>(host: H, screen: DeployScreen, ui: DeployUi<H, C, S>) {
	if (screen.machine === undefined) return undefined
	const facts: readonly Fact[] = [
		{label: 'CPU', value: screen.machine.cpu},
		{label: 'Memory', value: screen.machine.memory},
		{label: 'Disk', value: screen.machine.disk},
		...load('Load', screen.load)
	]
	return [
		ui.headline(host, {lead: ui.chip(host, {size: 56, symbol: 'cpu'}), title: screen.machine.name}),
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
