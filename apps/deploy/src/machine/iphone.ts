import {Array, Function, Option, Predicate, Struct, pipe} from 'effect'

import {couldNotLoad, READING, percentOf, rangeLabel} from '@deslop/components/format'
import {historyTicks} from '@deslop/components/native/mirror'
import {Modifier} from '@deslop/components/native/modifiers'
import {fact, list, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {listMessage, loadingSection} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {PaneRead, READY} from '@deslop/components/panes'
import type {Range} from '@deslop/components/range'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {iphonePalettes} from '@deslop/components/tokens'

import type {DeployScreen} from '#app'

import {MACHINE, HISTORY_UNAVAILABLE, noReadings} from './screen.ts'

import {appRow, CAPTION, resourceBands, trackHeader, trackLine} from '#home/iphone.ts'
import {
	alarmOf,
	capacityBands,
	hasReadings,
	heatLine,
	latestOf,
	restartMark,
	restartTrack,
	spikes,
	trackAxis
} from '#home/screen.ts'
import type {AppId} from '#inventory/contract.ts'

// The spans the iPhone's switch offers: a month's ten-minute slots read too fine at its width.
const PHONE_RANGES = ['10m', '1h', '24h', '7d'] as const satisfies readonly Range[]

export function problemRow(theme: Theme, id: string, problem: Option.Option<string>) {
	return Option.getOrUndefined(
		Option.map(problem, name => fact<never>(system, theme, {color: iphonePalettes[theme.scheme].warning, id, name}))
	)
}

// The span's CPU and RAM, Disk for the machine and a service's restarts, as the first card of a detail. It holds its height from the first read on: empty, redacted tracks until the span lands, a line only when the history failed.
export function chartSection(screen: DeployScreen, theme: Theme, id: Option.Option<AppId>) {
	const machine = Option.getOrUndefined(screen.machine)
	if (Predicate.isUndefined(machine)) return undefined
	const key = `chart:${Option.getOrElse(id, () => MACHINE)}`
	// A service's restarts plot under its CPU and RAM, even through a span with no readings, as a crash loop's can be.
	const restarts = pipe(
		id,
		Option.flatMap(() => Option.fromUndefinedOr(screen.detail)),
		Option.flatMap(Struct.get('restarts'))
	)
	// Restarts are read apart from the history, so a history that failed still says how often the service restarted.
	if (screen.history === 'failed') {
		return section<never>(system, key, '', [
			problemRow(theme, 'history', Option.some(HISTORY_UNAVAILABLE)),
			Option.getOrUndefined(
				Option.map(restarts, found => {
					const track = restartTrack(screen.processBoard, found)
					return fact<never>(system, theme, {
						id: 'restarts',
						name: track.label,
						value: track.note,
						valueColor: Predicate.isUndefined(track.tone) ? undefined : iphonePalettes[theme.scheme][track.tone]
					})
				})
			)
		])
	}
	// A read span with nothing in it says so, where a pending one holds the tracks' place.
	if (
		screen.history === 'read' &&
		!hasReadings(capacityBands(screen.processBoard, machine, id)) &&
		!Option.exists(restarts, found => found.pending || Array.isReadonlyArrayNonEmpty(found.at))
	) {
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
		resourceBands(theme, machine, screen.processBoard, id, {pending: screen.history === 'pending', restarts})
	)
}

// The machine's strip, CPU · RAM · Disk side by side in one card: each a quiet header with its peak as a share of capacity over its line on that capacity, and one time axis under all three. Until the span is read the same tracks stand redacted, so nothing moves when it lands.
function hostGraphs(screen: DeployScreen, theme: Theme) {
	const pending = screen.history === 'pending'
	return system
		.Column<never>()
		.key('host')
		.prop('alignment', 'leading')
		.prop('spacing', 6)
		.prop('modifiers', [
			Modifier.cases.padding.make({bottom: Option.some(2), top: Option.some(4)}),
			...(pending ? [Modifier.cases.redacted.make({reasons: ['placeholder']})] : [])
		])
		.children(
			system
				.Stack<never>()
				.prop('alignment', 'top')
				.prop('spacing', 14)
				.children(
					...Array.map(screen.host, track =>
						system
							.Column<never>()
							.key(track.metric)
							.prop('alignment', 'leading')
							.prop('spacing', 6)
							.prop('modifiers', [
								Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)}),
								Modifier.cases.accessibilityElement.make({children: 'ignore'}),
								Modifier.cases.accessibilityLabel.make({label: pending ? `${track.label}, ${READING}` : track.summary})
							])
							.children(trackHeader(theme, track, {font: CAPTION, stacked: true}), trackLine(theme, track, 40))
					)
				),
			historyTicks(trackAxis(screen.processBoard, screen))
				.key('axis')
				.prop('modifiers', [Modifier.cases.accessibilityHidden.make({hidden: true})])
		)
}

// A ranked row's trailing figure: a service in trouble its restarts, `↻5`, in the error ink, a spike its CPU in the warning ink, the rest their CPU.
function heatValue(theme: Theme, entry: DeployScreen['usage'][number]) {
	const palette = iphonePalettes[theme.scheme]
	const cpu = Option.match(latestOf(entry.cpu), {onNone: Function.constant(''), onSome: percentOf})
	if (entry.heat === 'error') {
		return {color: palette.error, value: restartMark(entry.restarts) ?? cpu}
	}
	// A service that keeps restarting says how often while its CPU stays low, as a crash loop between its runs.
	if (entry.tier === 2) return {color: palette.warning, value: restartMark(entry.restarts) ?? cpu}
	return {color: spikes(entry.cpu) ? palette.warning : undefined, value: cpu}
}

// The machine's page, the app's home: the live CPU · RAM · Disk strip, then every service ranked by heat, trouble first, each opening its processes in place. A search shows only what it finds.
export function machinePage(screen: DeployScreen, theme: Theme) {
	const failed = PaneRead.is('Failed')(screen.inventoryRead) ? screen.inventoryRead : undefined
	function content() {
		// An app opens its processes holding the ranking it was pressed in.
		const ranked = {...screen, toggleRoot: screen.expandApp}
		const palette = iphonePalettes[theme.scheme]
		if (screen.searching && PaneRead.is('Ready')(screen.inventoryRead)) {
			return list<never>(system, {
				grouped: true,
				key: 'found',
				rows: Array.isReadonlyArrayEmpty(screen.homeRows)
					? [listMessage<never>(system, {symbol: STATE_SYMBOLS.search, title: screen.emptyLabel})]
					: [
							section<never>(
								system,
								'found',
								'',
								Array.flatMap(screen.homeRows, app =>
									appRow(ranked, theme, app, Option.none(), Option.some({value: ''}))
								)
							)
						],
				selection: {id: screen.selection.id, select: screen.chosen}
			})
		}
		return list<never>(system, {
			grouped: true,
			key: MACHINE,
			rows: [
				section<never>(system, 'host', '', hostGraphs(screen, theme)),
				Predicate.isNotUndefined(failed) &&
					listMessage<never>(system, {
						cause: failed.cause,
						retry: screen.retry,
						symbol: STATE_SYMBOLS.failed,
						title: couldNotLoad(failed.noun)
					}),
				PaneRead.is('Loading')(screen.inventoryRead) && loadingSection<never>(system, 'services'),
				PaneRead.is('Ready')(screen.inventoryRead) &&
					section<never>(
						system,
						'services',
						'Services',
						Array.flatMap(screen.usage, entry => {
							const figure = heatValue(theme, entry)
							// The line takes the ink of the row's state, never of a spike, which its figure carries.
							const tone = Option.getOrUndefined(Option.map(alarmOf(entry.app.status.tone), state => palette[state]))
							return appRow(
								ranked,
								theme,
								entry.app,
								Option.none(),
								Option.some({
									subtitle: heatLine(entry.app),
									subtitleColor: tone,
									value: figure.value,
									valueColor: figure.color
								})
							)
						})
					)
			],
			selection: {id: screen.selection.id, select: screen.chosen}
		})
	}
	return {
		content,
		read: Predicate.isNotUndefined(failed) ? READY : screen.inventoryRead,
		title: screen.machineTitle,
		waiting: content
	} satisfies ColumnOptions<never>
}

// The machine beside the list where no service is chosen: its CPU, RAM and disk over the span on fixed 0–100 % of real capacity.
export function hostColumn(screen: DeployScreen, theme: Theme) {
	return Option.match(screen.machine, {
		onNone: () => ({content: Function.constUndefined, read: screen.inventoryRead, title: ''}),
		onSome: machine =>
			({
				content: () =>
					list<never>(system, {
						grouped: true,
						key: `host:${MACHINE}`,
						rows: [chartSection(screen, theme, Option.none())]
					}),
				read: screen.inventoryRead,
				title: machine.name
			}) satisfies ColumnOptions<never>
	})
}

// The span every figure reads, as a segmented switch under a page's title, never a menu.
export function spanViews(screen: DeployScreen) {
	return {
		choose: screen.pickRange,
		items: Array.map(PHONE_RANGES, range => ({id: range, label: rangeLabel(range)})),
		selected: screen.range
	}
}
