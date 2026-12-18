import type {Record} from 'effect'
import {Array, Option, Predicate, String, Struct} from 'effect'

import {inZone} from '@deslop/components/format'
import {MirrorChart} from '@deslop/components/native/mirror'
import {Modifier} from '@deslop/components/native/modifiers'
import {
	disclosure,
	fact,
	linkRow,
	list,
	opensMark,
	row,
	section,
	shownRow,
	stateMark,
	verdictRow
} from '@deslop/components/native/pane'
import {listMessage, loadingSection} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {PaneRead, shownItem} from '@deslop/components/panes'
import {sectionOf} from '@deslop/components/sections'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme, State, Tone} from '@deslop/components/tokens'

import type {ScopeScreen} from '#app'

import {SLOTS} from '#activity/contract.ts'
import {appTile} from '#activity/iphone.ts'
import {SECTIONS, durationPoints} from '#activity/shared.ts'
import {foundOf} from '#directory/screen.ts'
import type {AppRow, RouteRow} from '#directory/screen.ts'
import {metricRows, failingName} from '#metrics/screen.ts'
import type {MetricRow} from '#metrics/screen.ts'
import {SEARCH_WORDS} from '#search/screen.ts'
import type {BrowserParts} from '#search/screen.ts'
import type {LogLevel} from '#telemetry/contract.ts'
import {TRACE_WORDS} from '#traces/screen.ts'

// Each level's state, which its square mark takes: errors and warnings in their ink, the rest an outline.
const LEVEL_STATES = {
	debug: 'inactive',
	error: 'error',
	info: 'inactive',
	trace: 'inactive',
	warn: 'warning'
} as const satisfies Record<LogLevel, State>

// The ink a state word takes: only a state that needs a look has one.
function inkOf(scheme: Scheme, tone: Tone) {
	return tone === 'healthy' || tone === 'inactive' ? undefined : iphonePalettes[scheme][tone]
}

// One log entry's row, the same in the search and under a run: its level's square, the whole message, red when it is an error, and the second it was written.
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

// A route as every list draws it, the same row as the web's: its app's tile, its name, its state word in the state's ink and why after it, and its p95; a tap opens its telling run.
export function routeRow(theme: Theme, item: RouteRow, options: {readonly id?: string} = {}) {
	const ink = inkOf(theme.scheme, item.tone)
	return row<never>(system, theme, {
		id: options.id ?? item.id,
		label: item.label,
		mark: appTile(system, theme.scheme, item.app),
		name: item.name,
		nameMiddle: true,
		selects: item.id,
		subtitle: Option.getOrElse(item.word, () => item.facts),
		subtitleColor: Option.isSome(item.word) ? ink : undefined,
		subtitleDetail: Option.isSome(item.word) ? ` · ${item.facts}` : undefined,
		value: item.figure
	})
}

// A route in a list, wherever it shows: while the open Duo only shows its run beside the list, a tap on it is the choice, so it holds across a fold.
function listedRoute(
	screen: ScopeScreen,
	theme: Theme,
	item: RouteRow,
	shown: Option.Option<string>,
	id: string = item.id
) {
	return shownRow<never>(system, routeRow(theme, item, {id}), {
		id,
		press: (el, event) => screen.openRoute(el, event, item),
		shown: Option.isNone(screen.selection.id) && Option.contains(shown, item.id)
	})
}

// An app's row: its minutes under its name, its p95, and a disclosure; a tap opens its routes under it and a second closes them. A quiet app opens to say it ran nothing.
function appRows(screen: ScopeScreen, theme: Theme, app: AppRow, shown: Option.Option<string>) {
	const expanded = Option.contains(screen.openApp, app.app)
	const palette = iphonePalettes[theme.scheme]
	const ink = inkOf(theme.scheme, app.tone)
	return [
		row<never>(system, theme, {
			action: disclosure<never>(
				system,
				{expanded, label: `${expanded ? 'Hide' : 'Show'} the routes of ${app.name}`},
				el => screen.toggleApp(el, 'buttonPress', app.app)
			),
			figures: Array.isReadonlyArrayEmpty(app.bars)
				? undefined
				: MirrorChart<never>({
						down: [],
						history: true,
						readouts: [],
						slots: SLOTS,
						span: screen.range,
						ticks: [],
						up: durationPoints(app, palette)
					}).prop('modifiers', [
						Modifier.cases.frame.make({height: Option.some(24)}),
						Modifier.cases.frame.make({maxWidth: Option.some(Infinity)}),
						Modifier.cases.accessibilityHidden.make({hidden: true})
					]),
			id: app.id,
			label: app.label,
			mark: appTile(system, theme.scheme, app.app),
			name: app.name,
			subtitle: Option.getOrElse(app.word, () => app.facts),
			subtitleColor: Option.isSome(app.word) ? ink : undefined,
			subtitleDetail: Option.isSome(app.word) ? ` · ${app.facts}` : undefined,
			value: app.figure
		}),
		...(expanded
			? [
					...Array.match(app.routes, {
						onEmpty: () => [
							fact<never>(system, theme, {
								color: palette.ink2,
								id: `${app.id}:none`,
								name: TRACE_WORDS.noRuns(screen.range)
							})
						],
						onNonEmpty: routes =>
							Array.map(routes, route => listedRoute(screen, theme, route, shown, `${app.id}:${route.id}`))
					}),
					// Then the app's own logs and metrics, the sections narrowed to it.
					...Array.map(['logs', 'metrics'] as const, id => {
						const target = sectionOf(SECTIONS, id)
						return linkRow<never>(
							system,
							theme,
							{
								id: `${app.id}:${id}`,
								label: `${target.label} of ${app.name}`,
								mark: LogoTile<never>(system, {scheme: theme.scheme, symbol: target.symbol}),
								name: target.label,
								opens: 'inside'
							},
							el => screen.appSection(el, 'buttonPress', {app: app.app, section: id})
						)
					})
				]
			: [])
	]
}

// The Overview: the verdict, always in its place, opening what needs a look under it; then the slowest routes; then every app, each opening its routes in place. A search shows only the routes and apps it finds.
function overviewRows(screen: ScopeScreen, theme: Theme, filter: BrowserParts, shown: Option.Option<string>) {
	const symbol = sectionOf(SECTIONS, 'overview').symbol
	const query = String.trim(filter.value)
	if (String.isNonEmpty(query)) {
		const found = foundOf(query, screen.routes, screen.apps)
		if (Array.isReadonlyArrayEmpty(found.routes) && Array.isReadonlyArrayEmpty(found.apps)) {
			return [listMessage<never>(system, {symbol, title: SEARCH_WORDS.noRoutesFor(query)})]
		}
		return [
			Array.isReadonlyArrayNonEmpty(found.routes) &&
				section<never>(
					system,
					'routes',
					'Routes',
					Array.map(found.routes, item => listedRoute(screen, theme, item, shown)),
					{count: found.routes.length}
				),
			Array.isReadonlyArrayNonEmpty(found.apps) &&
				section<never>(
					system,
					'apps',
					'Apps',
					Array.flatMap(found.apps, app => appRows(screen, theme, app, shown)),
					{count: found.apps.length}
				)
		]
	}
	if (PaneRead.is('Loading')(screen.overviewRead)) return [loadingSection<never>(system, 'overview', 8)]
	return [
		section<never>(system, 'verdict', '', [
			verdictRow<never>(system, theme, {
				expanded: screen.lookOpen,
				toggle: el => screen.toggleLook(el, 'buttonPress'),
				verdict: screen.verdict
			}),
			...(screen.lookOpen ? Array.map(screen.look, item => listedRoute(screen, theme, item, shown)) : [])
		]),
		Array.isReadonlyArrayNonEmpty(screen.slowest) &&
			section<never>(
				system,
				'slowest',
				'Slowest routes',
				Array.map(screen.slowest, item => listedRoute(screen, theme, item, shown, `slowest:${item.id}`))
			),
		PaneRead.is('Loading')(screen.historyRead) && Array.isReadonlyArrayEmpty(screen.apps)
			? loadingSection<never>(system, 'apps', 4)
			: Array.isReadonlyArrayNonEmpty(screen.apps) &&
				section<never>(
					system,
					'apps',
					'Apps',
					Array.flatMap(screen.apps, app => appRows(screen, theme, app, shown)),
					{count: screen.apps.length}
				)
	]
}

// The log lines the search found, newest first: a line written in a run opens it; one without says all it has in its row. Until the first answer lands the list holds placeholder rows, and a new search keeps the last answer's rows in place.
function logRows(screen: ScopeScreen, theme: Theme, filter: BrowserParts) {
	const symbol = sectionOf(SECTIONS, 'logs').symbol
	const query = String.trim(filter.value)
	if (Predicate.isNotUndefined(filter.problem)) return [listMessage<never>(system, {symbol, title: filter.problem})]
	if (Array.isReadonlyArrayEmpty(filter.rows)) {
		return filter.loading
			? [loadingSection<never>(system, 'logs')]
			: [listMessage<never>(system, {symbol, title: SEARCH_WORDS.noLogs(query, screen.range)})]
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
					onNone: () => fact<never>(system, theme, options),
					onSome: trace =>
						linkRow<never>(system, theme, {...options, opens: 'inside'}, el =>
							screen.logTarget(el, 'buttonPress', trace, log.span)
						)
				})
			})
		)
	]
}

// A metric's row, which the list's selection opens: its app's tile, its name, red while an outcome fails, its kind under it, and its figure.
function metricRow(theme: Theme, metric: MetricRow) {
	return row<never>(system, theme, {
		action: opensMark<never>(system, 'inside'),
		color: metric.failing ? iphonePalettes[theme.scheme].error : undefined,
		id: metric.id,
		mark: appTile(system, theme.scheme, metric.app, metric.failing ? {failing: true} : {}),
		name: failingName(metric.name, {failing: metric.failing}),
		subtitle: metric.line,
		value: metric.value
	})
}

// The metrics of the hour, the failing ones first; a row opens its chart and labels.
function metricList(screen: ScopeScreen, theme: Theme, filter: BrowserParts) {
	const symbol = sectionOf(SECTIONS, 'metrics').symbol
	const query = String.trim(filter.value)
	if (PaneRead.is('Loading')(screen.metricsRead)) return [loadingSection<never>(system, 'metrics')]
	const metrics = metricRows(Option.fromUndefinedOr(screen.metrics), query, screen.openApp)
	if (Array.isReadonlyArrayEmpty(metrics)) {
		return [
			listMessage<never>(system, {
				symbol,
				title: String.isEmpty(query) ? SEARCH_WORDS.noMetrics(screen.range) : SEARCH_WORDS.noMetricsFor(query)
			})
		]
	}
	return [
		section<never>(
			system,
			'metrics',
			'',
			Array.map(metrics, metric => metricRow(theme, metric))
		)
	]
}

// The section shown, in one list across reads so the bar's search keeps the keyboard while rows land. Beside an Overview with something to look at, its first route stands chosen.
export function sectionList(
	screen: ScopeScreen,
	theme: Theme,
	filter: BrowserParts,
	layout: {readonly beside: boolean}
) {
	const selected = shownItem<string>({
		beside: layout.beside,
		chosen: screen.selection.id,
		opensOn: Option.map(Array.head(screen.look), Struct.get('id'))
	})
	const rows = {
		logs: () => logRows(screen, theme, filter),
		metrics: () => metricList(screen, theme, filter),
		overview: () => overviewRows(screen, theme, filter, selected)
	}[screen.section]()
	return list<never>(system, {key: screen.section, rows, selection: {id: selected, select: screen.chosen}})
}
