import {Array, Function, Option, Predicate} from 'effect'

import {NEEDS_LOOK} from '@deslop/components/format'
import {fact, list, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {listMessage} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {iphonePalettes} from '@deslop/components/tokens'

import type {DeployScreen} from '#app'

import {MACHINE, HISTORY_UNAVAILABLE, NO_READINGS} from './screen.ts'

import {appRow, resourceBands} from '#home/iphone.ts'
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
			fact<never>(system, theme, {color: iphonePalettes[theme.scheme].ink2, id: 'no-readings', name: NO_READINGS})
		)
	}
	return section<never>(
		system,
		key,
		'',
		resourceBands(theme, machine, screen.processBoard, id, {pending: screen.history === 'pending'})
	)
}

// The machine's page, the app's home: what needs a look, each row opening its detail, then CPU, RAM and Disk over the last hour on fixed 0–100% of real capacity.
export function machinePage(screen: DeployScreen, theme: Theme) {
	return Option.match(screen.machine, {
		onNone: () => ({content: Function.constUndefined, read: screen.inventoryRead, title: ''}),
		onSome: machine =>
			({
				content: () => {
					const found =
						Array.isReadonlyArrayEmpty(screen.homeRows) &&
						listMessage<never>(system, {symbol: 'magnifyingglass', title: screen.emptyLabel})
					const title = screen.searching ? '' : NEEDS_LOOK
					return list<never>(system, {
						key: MACHINE,
						rows: [
							Array.isReadonlyArrayNonEmpty(screen.homeRows)
								? section<never>(
										system,
										'look',
										title,
										Array.flatMap(screen.homeRows, app => appRow(screen, theme, app, Option.none()))
									)
								: undefined,
							// A search shows only what it finds, or says it found nothing; the charts wait until it clears.
							screen.searching ? found : chartSection(screen, theme, Option.none())
						],
						selection: {id: screen.selection.id, select: screen.chosen}
					})
				},
				// The rows stand on the inventory; the page draws the hour's first read itself, as redacted bands.
				read: screen.inventoryRead,
				title: machine.name
			}) satisfies ColumnOptions<never>
	})
}
