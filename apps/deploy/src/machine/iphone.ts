import {Function, Option, Predicate} from 'effect'

import {fact, list, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {PaneRead, READY} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'

import type {DeployScreen} from '#app'

import {MACHINE, HISTORY_UNAVAILABLE} from './screen.ts'

import {resourceBands} from '#home/iphone.ts'
import {capacityBands, hasReadings} from '#home/screen.ts'
import type {AppId} from '#inventory/contract.ts'

export function problemRow(theme: Theme, id: string, problem: Option.Option<string>) {
	return Option.getOrUndefined(
		Option.map(problem, name => fact<never>(system, theme, {color: iphonePalettes[theme.scheme].warning, id, name}))
	)
}

// The hour's CPU and RAM, and Disk for the machine, as the first section of a detail. It holds its height from the first read on: empty, redacted bands until the hour lands, a line only when the history failed.
export function chartSection(screen: DeployScreen, theme: Theme, id: Option.Option<AppId>) {
	const machine = Option.getOrUndefined(screen.machine)
	if (Predicate.isUndefined(machine)) return undefined
	const key = `chart:${Option.getOrElse(id, () => MACHINE)}`
	if (screen.history === 'failed') {
		return section<never>(system, key, '', problemRow(theme, 'history', Option.some(HISTORY_UNAVAILABLE)))
	}
	// A read hour with nothing in it says so, where a pending one holds the bands' place.
	if (screen.history === 'read' && !hasReadings(capacityBands(screen.processBoard, machine, id))) {
		return section<never>(
			system,
			key,
			'',
			fact<never>(system, theme, {
				color: iphonePalettes[theme.scheme].ink2,
				id: 'no-readings',
				name: 'No readings in the last hour'
			})
		)
	}
	return section<never>(
		system,
		key,
		'',
		resourceBands(theme, machine, screen.processBoard, id, {pending: screen.history === 'pending'})
	)
}

// The machine's page: CPU, RAM and Disk over the last hour on fixed 0–100% of real capacity.
export function machinePage(screen: DeployScreen, theme: Theme) {
	return Option.match(screen.machine, {
		onNone: () => ({content: Function.constUndefined, read: screen.inventoryRead, title: ''}),
		onSome: machine =>
			({
				content: () => list<never>(system, {key: MACHINE, rows: chartSection(screen, theme, Option.none())}),
				// The page draws the hour's first read itself, as redacted bands.
				read: PaneRead.is('Loading')(screen.historyRead) ? READY : screen.historyRead,
				title: machine.name
			}) satisfies ColumnOptions<never>
	})
}
