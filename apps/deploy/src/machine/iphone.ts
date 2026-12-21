import {Number, Array, String, Function, Option, Predicate, pipe} from 'effect'

import {couldNotLoad, READING, percentOf} from '@deslop/components/format'
import {historyTicks} from '@deslop/components/native/mirror'
import {Modifier} from '@deslop/components/native/modifiers'
import {list, section, foldRow, statusChip} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {listMessage, loadingSection} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {PaneRead, READY} from '@deslop/components/panes'
import {Range} from '@deslop/components/range'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {iphonePalettes} from '@deslop/components/tokens'

import type {DeployScreen} from '#app'

import {MACHINE} from './screen.ts'

import {detail} from '#app-detail/iphone.ts'
import {CAPTION, trackHeader, trackLine} from '#home/iphone.ts'
import {latestOf, spikes, trackAxis} from '#home/screen.ts'
import {workloadCover} from '#inventory/screen.ts'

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

// A ranked row's trailing figure: CPU in the error ink for a service in trouble, a spike its CPU in the warning ink, the rest their CPU.
function heatValue(theme: Theme, entry: DeployScreen['usage'][number]) {
	const palette = iphonePalettes[theme.scheme]
	const cpu = Option.match(latestOf(entry.cpu), {onNone: Function.constant(''), onSome: percentOf})
	if (entry.heat === 'error') {
		return {color: palette.error, value: cpu}
	}
	// A service that keeps restarting says how often while its CPU stays low, as a crash loop between its runs.
	if (entry.tier === 2) return {color: palette.warning, value: cpu}
	return {color: spikes(entry.cpu) ? palette.warning : undefined, value: cpu}
}

// A badge opens Scope independently of the row's disclosure.
function summary(screen: DeployScreen, theme: Theme, entry: DeployScreen['usage'][number]) {
	const app = entry.app
	const cover = workloadCover(app.title, app.item)
	const figure = heatValue(theme, entry)
	const failure = screen.failure(app.item)
	const subtitle = pipe(
		[...Array.map(app.sites, site => Option.some(site.label)), Option.fromUndefinedOr(entry.line)],
		Array.getSomes,
		Array.join(' · '),
		Option.liftPredicate(String.isNonEmpty),
		Option.getOrUndefined
	)
	const row = foldRow<never>(system, theme, {
		expanded: Option.contains(screen.id, app.id),
		id: app.id,
		mark: LogoTile<never>(system, {
			...(Predicate.isNotUndefined(cover.mark) && {pale: cover.mark.pale, source: cover.mark.source}),
			scheme: theme.scheme,
			symbol: cover.symbol
		}),
		name: app.title,
		nameMiddle: true,
		subtitle,
		subtitleColor: Predicate.isUndefined(entry.tone) ? undefined : iphonePalettes[theme.scheme][entry.tone],
		toggle: el => screen.expandApp(el, 'buttonPress', app.id),
		value: figure.value,
		valueColor: figure.color
	})
	if (Predicate.isUndefined(failure)) return row
	return system
		.Stack<never>()
		.key(app.id)
		.prop('spacing', 8)
		.children(
			row,
			screen.openUrl(
				system
					.Button<never>()
					.key('scope')
					.prop('modifiers', [
						Modifier.cases.buttonStyle.make({style: 'plain'}),
						Modifier.cases.accessibilityLabel.make({label: `${app.title}, ${failure.label} in Scope`})
					])
					.children(statusChip<never>(system, theme.scheme, 'error', failure.label)),
				'buttonPress',
				`scope://${failure.path}`
			)
		)
}

export function machinePage(screen: DeployScreen, theme: Theme) {
	const failed = PaneRead.is('Failed')(screen.inventoryRead) ? screen.inventoryRead : undefined
	function content() {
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
				...Array.flatMap(screen.groups, group => {
					const index = Array.findFirstIndex(group.entries, entry => Option.contains(screen.id, entry.app.id))
					const open = Option.getOrElse(index, () => group.entries.length)
					const [before, after] = Array.splitAt(group.entries, Number.increment(open))
					return [
						section<never>(
							system,
							group.title,
							group.title,
							Array.map(before, entry => summary(screen, theme, entry)),
							{count: group.entries.length}
						),
						...(Option.isSome(index) && Predicate.isNotUndefined(screen.detail)
							? detail(screen, theme, screen.detail)
							: []),
						Array.isReadonlyArrayNonEmpty(after) &&
							section<never>(
								system,
								'remaining',
								'',
								Array.map(after, entry => summary(screen, theme, entry))
							)
					]
				})
			]
		})
	}
	return {
		content,
		read: Predicate.isNotUndefined(failed) ? READY : screen.inventoryRead,
		title: screen.machineTitle,
		waiting: content
	} satisfies ColumnOptions<never>
}

// The span every figure reads, as a segmented switch under a page's title, never a menu.
export function spanViews(screen: DeployScreen) {
	return {
		choose: screen.pickRange,
		items: Array.map(Range.literals, range => ({id: range, label: range})),
		selected: screen.range
	}
}
