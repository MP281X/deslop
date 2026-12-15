import {Array, Option, Predicate, Record, String, Struct, pipe} from 'effect'

import {inZone} from '@deslop/components/format'
import type {Press, SFSymbol} from '@deslop/components/model'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {Modifier} from '@deslop/components/native/modifiers'
import {linkRow, list, opensMark, meter, row, rowAction, section, stateMark} from '@deslop/components/native/pane'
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
import {operationGroups, operationsMatching, type OperationRow} from '#operations/screen.ts'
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

const MODES = [
	{id: 'operations', label: 'Operations'},
	{id: 'metrics', label: 'Metrics'},
	{id: 'logs', label: 'Logs'}
] as const

const PROMPTS = {logs: 'Search Logs', metrics: 'Search Metrics', operations: 'Search Operations'} as const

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

// The failing operations, then the healthy ones under their app, every one listed.
function operationRows(screen: ScopeScreen, theme: Theme, filter: BrowserParts) {
	if (PaneRead.is('Loading')(screen.listRead)) return [loadingSection<never>(system, 'operations')]
	const query = String.trim(filter.value)
	const operations = operationsMatching(screen.operations, query)
	const groups = operationGroups(operations)
	function operationRow(operation: OperationRow) {
		return row<never>(system, theme, {
			figures:
				operation.failed &&
				meter<never>(system, theme.scheme, operation.failureShare, {label: operation.label, tone: 'error'}),
			id: operation.id,
			label: operation.label,
			mark: appTile(system, theme.scheme, operation.app, operation.failed ? {} : {failing: false}),
			name: operation.title
		})
	}
	const notice = screen.overviewNotice ?? screen.activityNotice
	return [
		Predicate.isNotUndefined(notice) && retryRow(theme, notice, screen.retry),
		Array.isReadonlyArrayNonEmpty(groups.failing) &&
			section<never>(system, 'failing', 'Failure rate', Array.map(groups.failing, operationRow)),
		...Array.map(groups.healthy, group =>
			section<never>(system, `app:${group.app}`, group.title, Array.map(group.rows, operationRow))
		),
		Predicate.isUndefined(notice) &&
			Array.isReadonlyArrayEmpty(groups.failing) &&
			Array.isReadonlyArrayEmpty(groups.healthy) &&
			listMessage<never>(system, {
				symbol: 'magnifyingglass',
				title: String.isNonEmpty(query) ? `No Results for “${query}”` : 'No runs in this range'
			})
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
		operations: () => operationRows(screen, theme, filter)
	}
	return list<never>(system, {
		key: 'home',
		rows: rows[filter.mode](),
		search: {
			host: h,
			input: filter.input,
			prompt: PROMPTS[filter.mode],
			query: filter.value,
			scopes: {choose: filter.chooseMode, options: MODES, selected: filter.mode}
		},
		selection: {id, select: screen.chosen}
	})
}
