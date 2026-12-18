import {Array, Function, Option, Predicate} from 'effect'

import {figureText} from '@deslop/components/format'
import {fact, list, section, verdictRow} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {listMessage} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {iphonePalettes} from '@deslop/components/tokens'

import type {DeployScreen} from '#app'

import {MACHINE, HISTORY_UNAVAILABLE, noReadings} from './screen.ts'

import {appRow, resourceBands} from '#home/iphone.ts'
import {LABEL, TimelineMetric, capacityBands, hasReadings} from '#home/screen.ts'
import type {AppId} from '#inventory/contract.ts'

export function problemRow(theme: Theme, id: string, problem: Option.Option<string>) {
	return Option.getOrUndefined(
		Option.map(problem, name => fact<never>(system, theme, {color: iphonePalettes[theme.scheme].warning, id, name}))
	)
}

// The hour's CPU and RAM, and Disk for the machine, as the first section of a detail. It holds its height from the first read on: empty, redacted bands until the hour lands, a line only when the history failed.
export function chartSection(
	screen: DeployScreen,
	theme: Theme,
	id: Option.Option<AppId>,
	options: {readonly only?: TimelineMetric} = {}
) {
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
				name: noReadings(screen.processBoard.range)
			})
		)
	}
	return section<never>(
		system,
		key,
		'',
		resourceBands(theme, machine, screen.processBoard, id, {only: options.only, pending: screen.history === 'pending'})
	)
}

// The machine's page, the app's home: its verdict, always in its place and opening what needs a look under it, then the chosen metric's hour on fixed 0–100% of real capacity, then the apps ranked by it, each opening its processes in place. A search shows only what it finds.
export function machinePage(screen: DeployScreen, theme: Theme) {
	return Option.match(screen.machine, {
		onNone: () => ({content: Function.constUndefined, read: screen.inventoryRead, title: ''}),
		onSome: machine =>
			({
				content: () => {
					// An app opens its processes holding the ranking it was pressed in, from the verdict or the ranking alike.
					const ranked = {...screen, toggleRoot: screen.expandApp}
					const look = Array.flatMap(screen.homeRows, app =>
						appRow(ranked, theme, app, Option.none(), Option.some({value: ''}))
					)
					const found = Array.isReadonlyArrayEmpty(screen.homeRows)
						? listMessage<never>(system, {symbol: STATE_SYMBOLS.search, title: screen.emptyLabel})
						: section<never>(system, 'found', '', look)
					// What needs a look stands under the verdict while it is open.
					const opened = screen.lookOpen ? look : []
					return list<never>(system, {
						key: MACHINE,
						rows: screen.searching
							? [found]
							: [
									section<never>(system, 'verdict', '', [
										verdictRow<never>(system, theme, {
											expanded: screen.lookOpen,
											toggle: el => screen.toggleLook(el, 'buttonPress'),
											verdict: screen.verdict
										}),
										...opened
									]),
									chartSection(screen, theme, Option.none(), {only: screen.usageMetric}),
									section<never>(
										system,
										'usage',
										`Apps by ${LABEL[screen.usageMetric]}`,
										Array.flatMap(screen.usage, entry =>
											appRow(
												ranked,
												theme,
												entry.app,
												Option.none(),
												Option.some({
													value: Option.match(entry.reading, {
														onNone: Function.constant('—'),
														onSome: reading => figureText(reading.figure)
													})
												})
											)
										)
									)
								],
						selection: {id: screen.selection.id, select: screen.chosen}
					})
				},
				// The rows stand on the inventory; the page draws the hour's first read itself, as redacted bands.
				read: screen.inventoryRead,
				subtitle: screen.headLine,
				title: machine.name,
				views: {
					choose: screen.pickUsageChoice,
					items: Array.map(TimelineMetric.literals, metric => ({id: metric, label: LABEL[metric]})),
					selected: screen.usageMetric
				}
			}) satisfies ColumnOptions<never>
	})
}
