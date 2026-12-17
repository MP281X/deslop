import {Array, Option, Predicate, Record, String, Struct, pipe} from 'effect'

import {inZone} from '@deslop/components/format'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {Modifier} from '@deslop/components/native/modifiers'
import {linkRow, list, opensMark, row, section, stateMark} from '@deslop/components/native/pane'
import type {ColumnLayout} from '@deslop/components/native/split'
import {listMessage, loadingSection} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {PaneRead, shownItem} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme, State, Tone} from '@deslop/components/tokens'

import type {ScopeScreen} from '#app'

import {appTile} from '#activity/iphone.ts'
import {STATE_INFO, ALL_APPS} from '#activity/shared.ts'
import {metricRows} from '#metrics/screen.ts'
import type {MetricRow} from '#metrics/screen.ts'
import {MODES, PLACEHOLDERS, SEARCH_WORDS} from '#search/screen.ts'
import type {BrowserParts} from '#search/screen.ts'
import type {LogLevel} from '#telemetry/contract.ts'

// Each level's state, which its square mark takes: errors and warnings in their ink, the rest an outline.
const LEVEL_STATES = {
	debug: 'inactive',
	error: 'error',
	info: 'inactive',
	trace: 'inactive',
	warn: 'warning'
} as const satisfies Record<LogLevel, State>

// One log entry's row, the same in the search and under a trace: its level's square, the whole message, red when it is an error, and the second it was written.
export function logRow(
	scheme: Scheme,
	log: {readonly id: string; readonly level: LogLevel; readonly message: string; readonly time: string}
) {
	return {
		color: log.level === 'error' ? iphonePalettes[scheme].error : undefined,
		id: log.id,
		mark: stateMark<never>(system, scheme, LEVEL_STATES[log.level], String.capitalize(log.level)),
		name: log.message,
		value: log.time,
		wrap: true
	}
}

// What the log search found, newest first: an entry with a trace opens it; one without says all it has in its row. Only an answer to this text, app and range is listed.
function logResults(screen: ScopeScreen, theme: Theme, filter: BrowserParts) {
	const query = String.trim(filter.value)
	if (String.isEmpty(query)) {
		return [listMessage<never>(system, {symbol: 'magnifyingglass', title: SEARCH_WORDS.empty})]
	}
	if (Predicate.isNotUndefined(filter.problem)) {
		return [listMessage<never>(system, {symbol: 'exclamationmark.triangle', title: filter.problem})]
	}
	// Until the answer lands the list holds placeholder rows, so waiting never reads as no results.
	if (filter.loading) return [loadingSection<never>(system, 'logs')]
	if (Array.isReadonlyArrayEmpty(filter.rows)) {
		return [listMessage<never>(system, {symbol: 'magnifyingglass', title: SEARCH_WORDS.noLogs(query)})]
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

// A metric's row, which the list's selection opens: its app's mark, its name, red while an outcome fails, its kind under it, and its figure. A healthy metric carries no mark of its state.
function metricRow(theme: Theme, metric: MetricRow) {
	return row<never>(system, theme, {
		action: opensMark<never>(system, 'inside'),
		color: metric.failing ? iphonePalettes[theme.scheme].error : undefined,
		id: metric.id,
		mark: appTile(system, theme.scheme, metric.app, metric.failing ? {failing: true} : {}),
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
			? [listMessage<never>(system, {symbol: 'chart.bar', title: SEARCH_WORDS.noMetrics(screen.range)})]
			: [
					listMessage<never>(system, {
						symbol: 'magnifyingglass',
						title: SEARCH_WORDS.noMetricsFor(String.trim(filter.value))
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

// An app's or operation's state as the problem list words it: only what needs a look is marked, healthy and quiet stay plain.
function chipOf(state: {readonly label: string; readonly tone: Tone}) {
	return state.tone === 'healthy' || state.tone === 'inactive' ? undefined : {label: state.label, state: state.tone}
}

// All apps, the row the open Duo shows beside the list before any tap. Selecting a row already selected changes nothing, so while it is only shown a tap opens it outright: the choice then holds across a fold, as any other row's does.
function allApps(screen: ScopeScreen, theme: Theme, options: {readonly shownOnly: boolean}) {
	const overview = row<never>(system, theme, {
		id: 'overview',
		mark: LogoTile<never>(system, {scheme: theme.scheme, symbol: 'waveform.path.ecg'}),
		name: ALL_APPS
	})
	if (!options.shownOnly) return overview
	return screen.openOverview(
		system
			.Group<never>()
			.key('overview:shown')
			.prop('modifiers', [Modifier.cases.onTapGesture.make({})])
			.children(overview),
		'globalEvent',
		true
	)
}

// The home leads with what failed, so a failing trace opens in one tap and its failing span in a second; then every app, a chip only on one that needs a look. It holds placeholders until both the hour and the range are read, so nothing moves when they land.
function homeRows(screen: ScopeScreen, theme: Theme, options: {readonly shownOnly: boolean}) {
	// Beside a trace, the app's operations: each name on one line, the minute it last ran, and a square only on one that needs a look.
	if (Predicate.isNotUndefined(screen.sidebar)) {
		return [
			section<never>(
				system,
				'operations',
				'',
				Array.map(screen.sidebar.rows, item =>
					row<never>(system, theme, {
						action: Option.getOrUndefined(
							Option.map(Option.fromUndefinedOr(chipOf(item.state)), found =>
								stateMark<never>(system, theme.scheme, found.state, found.label)
							)
						),
						id: item.id,
						label: `${item.name}, ${item.state.label}`,
						name: item.name,
						value: item.time
					})
				)
			)
		]
	}
	const apps = screen.hour.overview?.rows
	if (Predicate.isUndefined(apps) || screen.problemsLoading) return [loadingSection<never>(system, 'apps', 8)]
	return [
		Array.isReadonlyArrayNonEmpty(screen.problems) &&
			section<never>(
				system,
				'problems',
				'Failures',
				Array.map(screen.problems, problem =>
					row<never>(system, theme, {
						id: problem.id,
						label: `${problem.name}, ${problem.app}, ${problem.state.label}, ${problem.cause}, ${problem.age}`,
						mark: stateMark<never>(system, theme.scheme, problem.state.tone, problem.state.label),
						name: problem.name,
						subtitle: `${problem.app} · ${problem.cause}`,
						value: problem.age
					})
				),
				{count: screen.problems.length}
			),
		section<never>(system, 'apps', 'Apps', [
			allApps(screen, theme, options),
			...Array.map(apps, app =>
				row<never>(system, theme, {
					chip: chipOf(STATE_INFO[app.state]),
					id: app.id,
					mark: appTile(system, theme.scheme, app.app),
					name: app.name
				})
			)
		])
	]
}

// Keep one list and its search binding across modes and reads.
export function home(h: PhoneHost, screen: ScopeScreen, theme: Theme, filter: BrowserParts, layout: ColumnLayout) {
	// A trace opened from the failures keeps its row selected beside it.
	const chosen = pipe(
		Option.flatMap(screen.route.search.trace, trace =>
			Array.findFirst(screen.problems, problem => problem.trace === trace)
		),
		Option.map(Struct.get('id')),
		Option.orElse(() => screen.selection.id)
	)
	const id = shownItem<string>({beside: layout.beside, chosen, opensOn: Option.fromUndefinedOr(screen.defaultId)})
	const rows = {
		logs: () => logResults(screen, theme, filter),
		metrics: () => metricResults(screen, theme, filter),
		operations: () => homeRows(screen, theme, {shownOnly: Option.isNone(chosen) && Option.contains(id, 'overview')})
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
						prompt: PLACEHOLDERS[filter.mode],
						query: filter.value,
						scopes: {choose: filter.chooseMode, options: MODES, selected: filter.mode}
					},
		selection: {id, select: screen.chosen}
	})
}
