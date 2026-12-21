import {Array, Function, Option, Predicate} from 'effect'

import {SLOTS} from '@deslop/components/board'
import {READING, percentOf, rangeLabel} from '@deslop/components/format'
import {text} from '@deslop/components/native/grouped'
import {MirrorChart} from '@deslop/components/native/mirror'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {fact, list, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {listMessage} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import type {Range} from '@deslop/components/range'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {iphonePalettes, resourceInks} from '@deslop/components/tokens'

import type {DeployScreen} from '#app'

import {MACHINE, HISTORY_UNAVAILABLE, noReadings} from './screen.ts'

import {appRow, resourceBands} from '#home/iphone.ts'
import type {TimelineMetric} from '#home/screen.ts'
import {
	alarmOf,
	capacityBands,
	capacityPoints,
	hasReadings,
	heatLine,
	latestOf,
	restartMark,
	spikes
} from '#home/screen.ts'
import type {AppId} from '#inventory/contract.ts'

// The spans the iPhone's switch offers: a month's ten-minute slots read too fine at its width.
const PHONE_RANGES = ['10m', '1h', '24h', '7d'] as const satisfies readonly Range[]

const CAPTION = Modifier.cases.font.make({textStyle: Option.some('caption')})
const FIGURE = Modifier.cases.font.make({textStyle: Option.some('title3'), weight: Option.some('semibold')})
const DIGITS = Modifier.cases.monospacedDigit.make({})
const ONE_LINE = Modifier.cases.lineLimit.make({limit: 1})
const NUMERIC = Modifier.cases.contentTransition.make({transitionType: 'numericText'})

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

// The machine's live strip, CPU · RAM · Disk side by side: each figure in its state's ink near the top, what it is of, and its span drawn on the machine's real capacity. Until the span is read the same tiles stand redacted, so nothing moves when it lands.
function hostTiles(screen: DeployScreen, theme: Theme, bands: Option.Option.Value<DeployScreen['host']>) {
	const palette = iphonePalettes[theme.scheme]
	const pending = screen.history === 'pending'
	return system
		.Stack<never>()
		.key('host')
		.prop('alignment', 'top')
		.prop('spacing', 16)
		.prop('modifiers', [
			Modifier.cases.padding.make({bottom: Option.some(4), top: Option.some(4)}),
			...(pending ? [Modifier.cases.redacted.make({reasons: ['placeholder']})] : [])
		])
		.children(
			...Array.map(bands, band =>
				system
					.Column<never>()
					.key(band.metric)
					.prop('alignment', 'leading')
					.prop('spacing', 4)
					.prop('modifiers', [
						Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)}),
						Modifier.cases.accessibilityElement.make({children: 'ignore'}),
						Modifier.cases.accessibilityLabel.make({
							label: pending
								? `${band.label}, ${READING}`
								: Array.join(
										[`${band.label} ${band.value}`, ...Option.toArray(Option.fromUndefinedOr(band.note))],
										', '
									)
						})
					])
					.children(
						text(band.label, [CAPTION, SECONDARY, ONE_LINE]),
						text(band.value, [
							FIGURE,
							DIGITS,
							NUMERIC,
							ONE_LINE,
							Modifier.cases.minimumScaleFactor.make({factor: 0.7}),
							...(Predicate.isUndefined(band.tone)
								? []
								: [Modifier.cases.foregroundStyle.make({style: palette[band.tone]})])
						]),
						text(band.note ?? ' ', [
							CAPTION,
							SECONDARY,
							DIGITS,
							ONE_LINE,
							Modifier.cases.minimumScaleFactor.make({factor: 0.75})
						]),
						MirrorChart<never>({
							down: [],
							history: true,
							readouts: [],
							slots: SLOTS,
							span: screen.range,
							ticks: [],
							up: capacityPoints(band, {
								...palette,
								progress: band.metric === 'storage' ? palette.ink2 : resourceInks[theme.scheme][band.metric]
							}),
							verticalGuide: false
						}).prop('modifiers', [
							Modifier.cases.frame.make({height: Option.some(28)}),
							Modifier.cases.frame.make({maxWidth: Option.some(Infinity)}),
							Modifier.cases.accessibilityHidden.make({hidden: true})
						])
					)
			)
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
	return Option.match(screen.machine, {
		onNone: () => ({content: Function.constUndefined, read: screen.inventoryRead, title: ''}),
		onSome: machine =>
			({
				content: () => {
					// An app opens its processes holding the ranking it was pressed in.
					const ranked = {...screen, toggleRoot: screen.expandApp}
					const palette = iphonePalettes[theme.scheme]
					if (screen.searching) {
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
							screen.history === 'failed'
								? section<never>(system, 'host', '', problemRow(theme, 'history', Option.some(HISTORY_UNAVAILABLE)))
								: Option.getOrUndefined(
										Option.map(screen.host, bands =>
											section<never>(system, 'host', '', hostTiles(screen, theme, bands))
										)
									),
							section<never>(
								system,
								'services',
								'Services',
								Array.flatMap(screen.usage, entry => {
									const figure = heatValue(theme, entry)
									// The line takes the ink of the row's state, never of a spike, which its figure carries.
									const tone = Option.getOrUndefined(
										Option.map(alarmOf(entry.app.status.tone), state => palette[state])
									)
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
				},
				// The rows stand on the inventory; the strip draws the span's first read itself, redacted.
				read: screen.inventoryRead,
				title: machine.name
			}) satisfies ColumnOptions<never>
	})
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
