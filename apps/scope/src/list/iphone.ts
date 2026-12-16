import {Array, Option, Predicate, Record, String, Struct, pipe} from 'effect'

import {inZone} from '@deslop/components/format'
import type {SFSymbol} from '@deslop/components/model'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {linkRow, list, opensMark, row, section} from '@deslop/components/native/pane'
import type {ColumnLayout} from '@deslop/components/native/split'
import {listMessage, loadingSection, searching} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {PaneRead, shownItem} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import type {ScopeScreen} from '#app'

import {appTile} from '#activity/iphone.ts'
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
	if (Predicate.isNotUndefined(filter.problem)) {
		return [listMessage<never>(system, {symbol: 'exclamationmark.triangle', title: filter.problem})]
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

	if (Array.isReadonlyArrayEmpty(metrics)) {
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

function homeRows(screen: ScopeScreen, theme: Theme) {
	if (Predicate.isNotUndefined(screen.sidebar)) {
		return Array.map(screen.sidebar.rows, item =>
			row<never>(system, theme, {
				action: system
					.Text<never>()
					.prop('text', item.time)
					.prop('modifiers', [
						Modifier.cases.font.make({textStyle: Option.some('caption2')}),
						Modifier.cases.monospacedDigit.make({}),
						SECONDARY
					]),
				id: item.id,
				label: `${item.name}, ${item.state.label}`,
				mark: system
					.Image<never>()
					.prop('systemName', item.state.nativeSymbol)
					.prop('modifiers', [
						Modifier.cases.foregroundStyle.make({style: iphonePalettes[theme.scheme][item.state.tone]})
					]),
				name: item.name,
				wrap: true
			})
		)
	}
	return [
		row<never>(system, theme, {
			id: 'overview',
			mark: system.Image<never>().prop('systemName', 'waveform.path.ecg'),
			name: 'All apps'
		}),
		...Array.map(screen.hour.overview?.rows ?? [], app =>
			row<never>(system, theme, {id: app.id, mark: appTile(system, theme.scheme, app.app), name: app.name})
		)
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
