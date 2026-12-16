import {Array, Option, Predicate, Record, String, Struct, pipe} from 'effect'

import {inZone} from '@deslop/components/format'
import type {Press, SFSymbol} from '@deslop/components/model'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {MirrorChart} from '@deslop/components/native/mirror'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {MARK_GAP, linkRow, list, opensMark, row, rowAction, section, stateMark} from '@deslop/components/native/pane'
import type {ColumnLayout} from '@deslop/components/native/split'
import {listMessage, loadingSection, searching} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {PaneRead, shownItem} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import type {ScopeScreen} from '#app'

import {SLOTS} from '#activity/contract.ts'
import {appTile} from '#activity/iphone.ts'
import {olderLabel} from '#activity/shared.ts'
import {metricRows} from '#metrics/screen.ts'
import type {MetricRow} from '#metrics/screen.ts'
import {MODES} from '#search/screen.ts'
import type {BrowserParts} from '#search/screen.ts'
import type {LogLevel} from '#telemetry/contract.ts'

// Each level's mark.
const LEVELS = {
	debug: 'ant',
	error: 'xmark.octagon',
	info: 'info.circle',
	trace: 'point.topleft.down.to.point.bottomright.curvepath',
	warn: 'exclamationmark.triangle'
} as const satisfies Record<LogLevel, SFSymbol>

const PROMPTS = {logs: 'Search Logs', metrics: 'Search Metrics'} as const

// The height of an app's line in the hour.
const LINE_HEIGHT = 40

export function retryRow(theme: Theme, message: string, press: Press) {
	return section<never>(
		system,
		message,
		'',
		row<never>(system, theme, {
			action: rowAction<never>(system, {disabled: false, label: 'Retry'}, el => press(el, 'buttonPress')),
			color: iphonePalettes[theme.scheme].error,
			id: message,
			mark: stateMark<never>(system, theme.scheme, 'error', 'Failed'),
			name: message,
			wrap: true
		})
	)
}

// One log entry's row, the same in the search and under a trace: its level's mark in the level's colour, the whole message, red when it is an error, and the second it was written.
export function logRow(
	scheme: Scheme,
	log: {readonly id: string; readonly level: LogLevel; readonly message: string; readonly time: string}
) {
	const palette = iphonePalettes[scheme]
	const tone = {error: palette.error, warn: palette.warning}
	return {
		color: log.level === 'error' ? palette.error : undefined,
		id: log.id,
		mark: system
			.Image<never>()
			.prop('systemName', LEVELS[log.level])
			.prop('modifiers', [
				Modifier.cases.font.make({textStyle: Option.some('body')}),
				Modifier.cases.foregroundStyle.make({
					style: log.level === 'error' || log.level === 'warn' ? tone[log.level] : palette.ink2
				}),
				Modifier.cases.frame.make({width: Option.some(24)}),
				Modifier.cases.accessibilityLabel.make({label: String.capitalize(log.level)})
			]),
		name: log.message,
		value: log.time,
		wrap: true
	}
}

// What the log search found, newest first: an entry with a trace opens it; one without says all it has in its row. Only an answer to this text, app and range is listed.
function logResults(screen: ScopeScreen, theme: Theme, filter: BrowserParts) {
	const query = String.trim(filter.value)
	if (String.isEmpty(query)) {
		return [listMessage<never>(system, {symbol: 'magnifyingglass', title: 'Enter text to search logs'})]
	}
	if (filter.failed) {
		return [
			listMessage<never>(system, {
				retry: screen.retry,
				symbol: 'exclamationmark.triangle',
				title: 'Couldn’t Search Logs'
			})
		]
	}
	// Until the answer lands the list says it is searching, so waiting never reads as no results.
	if (filter.loading) {
		return [searching<never>(system, theme, 'Searching Logs')]
	}
	if (Array.isReadonlyArrayEmpty(filter.rows)) {
		return [listMessage<never>(system, {symbol: 'magnifyingglass', title: `No Results for “${query}”`})]
	}
	return [
		section<never>(
			system,
			'logs',
			'',
			Array.map(filter.rows, log => {
				const options = logRow(theme.scheme, {
					id: `log:${log.id}`,
					level: log.level,
					message: log.message,
					time: inZone(log.time, 'second')
				})
				return Option.match(log.trace, {
					onNone: () => row<never>(system, theme, options),
					onSome: trace =>
						linkRow<never>(system, theme, {...options, opens: 'inside'}, el =>
							screen.logTarget(el, 'buttonPress', trace, log.span)
						)
				})
			})
		)
	]
}

// A metric's row, which the list's selection opens: its app's mark, its name, red while an outcome fails, its kind under it, and its figure.
function metricRow(theme: Theme, metric: MetricRow) {
	return row<never>(system, theme, {
		action: opensMark<never>(system, 'inside'),
		color: metric.failing ? iphonePalettes[theme.scheme].error : undefined,
		id: metric.id,
		mark: appTile(system, theme.scheme, metric.app, {failing: metric.failing}),
		name: metric.failing ? `Failed · ${metric.name}` : metric.name,
		subtitle: metric.kind,
		value: metric.value
	})
}

// The metrics the range holds, grouped by app, the failing ones first; a row opens its chart and labels.
function metricResults(screen: ScopeScreen, theme: Theme, filter: BrowserParts) {
	// Keep search attached while the first read is pending.
	if (PaneRead.is('Loading')(screen.metricsRead)) return [loadingSection<never>(system, 'metrics')]
	const metrics = metricRows(Option.fromUndefinedOr(screen.metrics), filter.value)
	const notice = Predicate.isNotUndefined(screen.metricsNotice) && retryRow(theme, screen.metricsNotice, screen.retry)
	if (Array.isReadonlyArrayEmpty(metrics)) {
		if (notice !== false) return [notice]
		return String.isEmpty(String.trim(filter.value))
			? [listMessage<never>(system, {symbol: 'chart.bar', title: 'No Metrics in This Time Frame'})]
			: [
					listMessage<never>(system, {
						symbol: 'magnifyingglass',
						title: `No Results for “${String.trim(filter.value)}”`
					})
				]
	}

	return [
		notice,
		...pipe(
			metrics,
			Array.groupBy(Struct.get('app')),
			Record.toEntries,
			Array.map(group =>
				section<never>(
					system,
					`metric:${group[0]}`,
					String.capitalize(group[0]),
					Array.map(group[1], metric => metricRow(theme, metric))
				)
			)
		)
	]
}

// A section's heading as the system sets it.
function heading(text: string) {
	return system
		.Slot<never>()
		.prop('name', 'header')
		.children(system.Text<never>().prop('text', text).prop('modifiers', [SECONDARY]))
}

// A section still on its first read: its heading stays, so the home keeps its shape, over the system's spinner in place of its rows.
function waitingSection(key: string, label: string, header: ReturnType<typeof heading>) {
	return system
		.Section<never>()
		.key(key)
		.children(
			header,
			system
				.Slot<never>()
				.prop('name', 'content')
				.children(
					system
						.Progress<never>()
						.key(`${key}:loading`)
						.prop('modifiers', [
							Modifier.cases.frame.make({maxWidth: Option.some(Infinity)}),
							Modifier.cases.accessibilityLabel.make({label})
						])
				)
		)
}

// Every app's hour, the newest failure first and the quiet apps last: its mark beside a line in quiet ink, red only where it reaches a failed run, a quiet app's blank. Selecting a row opens the app's operations. A replayed hour names itself and offers the live one back.
function hourSection(screen: ScopeScreen, theme: Theme) {
	const palette = iphonePalettes[theme.scheme]
	const trailing = screen.hour.live
		? system.Text<never>().prop('text', 'Last hour').prop('modifiers', [SECONDARY])
		: screen.incidents.live(system.Button<never>().prop('label', 'Live'), 'buttonPress')
	if (PaneRead.is('Failed')(screen.hour.read)) return retryRow(theme, screen.hour.read.message, screen.retry)
	// The heading names the hour, and at its end Last hour or the Live button.
	const header = system
		.Slot<never>()
		.prop('name', 'header')
		.children(
			system.Stack<never>().children(
				system
					.Text<never>()
					.prop('text', screen.hour.title ?? 'Runs')
					.prop('modifiers', [SECONDARY]),
				system.Spacer<never>(),
				trailing
			)
		)
	// The hour on its way keeps its heading, so a replay says which hour it waits for and keeps Live in reach.
	if (PaneRead.is('Loading')(screen.hour.read)) return waitingSection('hour', 'Loading runs', header)
	const lines = screen.hour.lines ?? []
	if (Array.isReadonlyArrayEmpty(lines)) {
		return system
			.Section<never>()
			.key('hour')
			.children(
				header,
				system
					.Slot<never>()
					.prop('name', 'content')
					.children(row<never>(system, theme, {id: 'hour:none', name: 'No apps in this hour'}))
			)
	}
	return system
		.Section<never>()
		.key('hour')
		.children(
			header,
			system
				.Slot<never>()
				.prop('name', 'content')
				.children(
					Array.map(lines, line => {
						const id = `app:${line.app}`
						return system
							.Stack<never>()
							.key(id)
							.prop('spacing', MARK_GAP)
							.prop('modifiers', [
								Modifier.cases.rowAnchor.make({key: id}),
								Modifier.cases.tag.make({tag: id}),
								Modifier.cases.contentShape.make({shape: 'rectangle'}),
								Modifier.cases.accessibilityElement.make({children: 'ignore'}),
								Modifier.cases.accessibilityLabel.make({label: line.label})
							])
							.children(
								appTile(system, theme.scheme, line.app),
								// Each stretch is its own series, sharing its ends with its neighbours, so a colour never bleeds into the next.
								line.state === 'quiet'
									? system
											.Spacer<never>()
											.prop('modifiers', [Modifier.cases.frame.make({height: Option.some(LINE_HEIGHT)})])
									: MirrorChart<never>({
											down: [],
											line: true,
											readouts: [],
											slots: SLOTS,
											span: 'hour',
											ticks: [],
											up: Array.flatMap(line.stretches, stretch =>
												Array.map(Array.range(stretch.from, stretch.to), minute => {
													const runs = line.runs[minute] ?? 0
													return {
														color: stretch.failed ? palette.error : palette.ink3,

														x: minute,
														y: runs / line.peak
													}
												})
											)
										}).prop('modifiers', [
											Modifier.cases.frame.make({height: Option.some(LINE_HEIGHT), maxWidth: Option.some(Infinity)}),
											Modifier.cases.accessibilityHidden.make({hidden: true})
										])
							)
					})
				)
		)
}

// The last ten days' incidents, the newest few first and Show older for a page more: the app's mark, the operation that failed and how long ago. A tap replays its hour in place, a second tap the live one; while that hour is on its way the chosen row holds a spinner where its age was. Under the chosen one, the span it broke at and what it said, which opens the trace.
function incidentSection(screen: ScopeScreen, theme: Theme) {
	if (PaneRead.is('Loading')(screen.incidents.read)) {
		return waitingSection('incidents', 'Loading incidents', heading('Incidents'))
	}
	if (PaneRead.is('Failed')(screen.incidents.read)) {
		return retryRow(theme, screen.incidents.read.message, screen.retry)
	}
	if (Array.isReadonlyArrayEmpty(screen.incidents.rows)) {
		return section<never>(system, 'incidents', 'Incidents', [
			row<never>(system, theme, {id: 'incidents:none', name: 'None in 10 days'}).prop('modifiers', [
				Modifier.cases.rowAnchor.make({key: 'incidents:none'})
			])
		])
	}
	const replaying = PaneRead.is('Loading')(screen.hour.read)
	return section<never>(system, 'incidents', 'Incidents', [
		...Array.flatMap(screen.incidents.rows, incident => {
			const chosen = screen.incidents.chosen === incident.trace
			return [
				screen.incidents.press(
					system
						.Button<never>()
						.key(incident.id)
						.prop('modifiers', [
							Modifier.cases.rowAnchor.make({key: incident.id}),
							Modifier.cases.foregroundStyle.make({style: {hierarchical: 'primary'}}),
							...(chosen ? [Modifier.cases.accessibilityAddTraits.make({traits: ['isSelected']})] : [])
						])
						.children(
							row<never>(system, theme, {
								action: chosen && replaying ? system.Progress<never>().key('replaying') : undefined,
								headline: chosen,
								id: incident.id,
								// SwiftUI reads the trailing value after this label.
								label: `${incident.app}, ${incident.name}`,
								mark: appTile(system, theme.scheme, incident.app),
								name: incident.name,
								// The chosen row's age gives way, as its hour now says when.
								value: chosen ? undefined : incident.ago
							}).prop('modifiers', [Modifier.cases.contentShape.make({shape: 'rectangle'})])
						),
					'buttonPress',
					incident.trace
				),
				...(chosen && Predicate.isNotUndefined(incident.cause)
					? [
							linkRow<never>(
								system,
								theme,
								{
									color: iphonePalettes[theme.scheme].error,
									id: `${incident.id}:cause`,
									name: incident.cause.name,
									opens: 'inside',
									subtitle: incident.cause.line,
									wrap: true
								},
								el => screen.logTarget(el, 'buttonPress', incident.trace, Option.none())
							)
						]
					: [])
			]
		}),
		screen.incidents.older > 0 &&
			screen.incidents.showOlder(
				system
					.Button<never>()
					.key('incidents:older')
					.prop('label', olderLabel(screen.incidents.more))
					.prop('modifiers', [Modifier.cases.rowAnchor.make({key: 'incidents:older'})]),
				'buttonPress'
			)
	])
}

// The home: every app's hour over the last ten days' incidents.
function homeRows(screen: ScopeScreen, theme: Theme) {
	return [
		Predicate.isNotUndefined(screen.incidents.notice) && retryRow(theme, screen.incidents.notice, screen.retry),
		hourSection(screen, theme),
		incidentSection(screen, theme)
	]
}

// Keep one list and its search binding across modes and reads.
export function home(h: PhoneHost, screen: ScopeScreen, theme: Theme, filter: BrowserParts, layout: ColumnLayout) {
	const id = shownItem<string>({
		beside: layout.beside,
		chosen: screen.selection.id,
		opensOn: Option.fromUndefinedOr(screen.defaultId)
	})
	const rows = {
		logs: () => logResults(screen, theme, filter),
		metrics: () => metricResults(screen, theme, filter),
		operations: () => homeRows(screen, theme)
	}
	return list<never>(system, {
		key: 'home',
		rows: rows[filter.mode](),
		// The logs and metrics search in place; the home has no search of its own.
		search:
			filter.mode === 'operations'
				? undefined
				: {
						host: h,
						input: filter.input,
						prompt: PROMPTS[filter.mode],
						query: filter.value,
						scopes: {choose: filter.chooseMode, options: MODES, selected: filter.mode}
					},
		selection: {id, select: screen.chosen}
	})
}
