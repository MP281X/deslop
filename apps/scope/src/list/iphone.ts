import {Array, Option, Predicate, String, Struct} from 'effect'

import {inZone} from '@deslop/components/format'
import {text} from '@deslop/components/native/grouped'
import {MirrorChart} from '@deslop/components/native/mirror'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {MONO_VALUE, turningChevron, fact, list, opensMark, row, section, shownRow} from '@deslop/components/native/pane'
import {listMessage, loadingSection, placeholder} from '@deslop/components/native/states'
import {system, packageView} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {toolbarControl} from '@deslop/components/native/toolbar-control'
import {PaneRead, shownItem} from '@deslop/components/panes'
import {pickMenu} from '@deslop/components/range'
import {sectionOf} from '@deslop/components/sections'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme, Tone} from '@deslop/components/tokens'

import type {ScopeScreen} from '#app'

import {SLOTS} from '#activity/contract.ts'
import {appTile} from '#activity/iphone.ts'
import {SECTIONS, durationPoints} from '#activity/shared.ts'
import type {AppRow, RouteRow} from '#directory/screen.ts'
import {metricRows, failingName} from '#metrics/screen.ts'
import type {MetricRow} from '#metrics/screen.ts'
import {SEARCH_WORDS} from '#search/screen.ts'
import type {BrowserParts} from '#search/screen.ts'
import type {LogLevel} from '#telemetry/contract.ts'
import {logSummary} from '#telemetry/shared.ts'
import {TRACE_WORDS} from '#traces/screen.ts'

// The ink a state word takes: only a state that needs a look has one.
function inkOf(scheme: Scheme, tone: Tone) {
	return tone === 'healthy' || tone === 'inactive' ? undefined : iphonePalettes[scheme][tone]
}

type LogLineEncoded = {color?: string; level: string; message: string; time: string}
const lineView = packageView<LogLineEncoded>('LogLineView', {}, 'ScopeWaterfall')

export function logRow(
	scheme: Scheme,
	log: {readonly id: string; readonly level: LogLevel; readonly message: string; readonly time: string}
) {
	const palette = iphonePalettes[scheme]
	const warning = log.level === 'warn' ? palette.warning : undefined
	return lineView<never>()
		.key(log.id)
		.prop('message', String.replace(log.message, /[\r\n]+/gu, ' '))
		.prop('time', log.time)
		.prop('level', log.level)
		.prop('color', log.level === 'error' ? palette.error : warning)
}

// Stack latency below the name at large type sizes and in the narrow portrait sidebar.
function heading(screen: ScopeScreen, theme: Theme, item: RouteRow | AppRow) {
	const title = text(item.name, [
		Modifier.cases.lineLimit.make({limit: 1}),
		Modifier.cases.truncationMode.make({mode: 'middle'})
	])
	const latency = text(item.figure, [MONO_VALUE, SECONDARY, Modifier.cases.fixedSize.make({horizontal: true})])
	if (theme.large || (screen.wide && theme.height > theme.width)) {
		return system.Column<never>().prop('alignment', 'leading').prop('spacing', 2).children(title, latency)
	}
	return system
		.Stack<never>()
		.prop('alignment', 'firstTextBaseline')
		.prop('spacing', 8)
		.children(title, system.Spacer<never>(), latency)
}

function summary(line: string, theme: Theme, tone: Tone) {
	const ink = inkOf(theme.scheme, tone)
	return text(String.replace(line, /[\r\n]+/gu, ' '), [
		Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
		Modifier.cases.lineLimit.make({limit: 2}),
		Predicate.isUndefined(ink) ? SECONDARY : Modifier.cases.foregroundStyle.make({style: ink})
	])
}

// A route in a list, wherever it shows: while the open Duo only shows its run beside the list, a tap on it is the choice, so it holds across a fold.
function listedRoute(
	screen: ScopeScreen,
	theme: Theme,
	item: RouteRow,
	shown: Option.Option<string>,
	id: string = item.id
) {
	return shownRow<never>(
		system,
		system
			.Column<never>()
			.key(id)
			.prop('alignment', 'leading')
			.prop('spacing', 2)
			.prop('modifiers', [
				Modifier.cases.rowAnchor.make({key: id, selects: Option.some(item.id)}),
				Modifier.cases.tag.make({tag: item.id}),
				Modifier.cases.contentShape.make({shape: 'rectangle'}),
				Modifier.cases.accessibilityElement.make({children: 'combine'}),
				Modifier.cases.accessibilityLabel.make({label: item.label})
			])
			.children(
				heading(screen, theme, item),
				summary(item.failing ? Option.getOrElse(item.cause, () => item.line) : item.line, theme, item.tone),
				item.failing &&
					Option.isSome(item.cause) &&
					text(Array.join([...Option.toArray(item.word), item.appTitle, item.failedCount], ' · '), [
						Modifier.cases.font.make({textStyle: Option.some('footnote')}),
						SECONDARY
					])
			),
		{
			id,
			press: (el, event) => screen.openRoute(el, event, item),
			shown: Option.isNone(screen.selection.id) && Option.contains(shown, item.id)
		}
	)
}

// An app's row: its minutes under its name, its p95, and a disclosure; a tap opens its routes under it and a second closes them. A quiet app opens to say it ran nothing.
function appRows(screen: ScopeScreen, theme: Theme, app: AppRow, shown: Option.Option<string>) {
	const expanded = Option.contains(screen.openApp, app.app)
	const palette = iphonePalettes[theme.scheme]
	return [
		screen.toggleApp(
			system
				.Button<never>()
				.key(app.id)
				.prop('modifiers', [
					Modifier.cases.buttonStyle.make({style: 'plain'}),
					Modifier.cases.rowAnchor.make({key: app.id}),
					Modifier.cases.accessibilityLabel.make({label: `${app.label}, ${expanded ? 'Hide' : 'Show'} routes`})
				])
				.children(
					system
						.Stack<never>()
						.prop('spacing', 8)
						.prop('modifiers', [Modifier.cases.contentShape.make({shape: 'rectangle'})])
						.children(
							system
								.Column<never>()
								.prop('alignment', 'leading')
								.prop('spacing', 2)
								.children(
									heading(screen, theme, app),
									summary(expanded ? app.expandedLine : app.line, theme, app.tone),
									Array.isReadonlyArrayEmpty(app.bars)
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
											])
								),
							turningChevron<never>(system, {expanded})
						)
				),
			'buttonPress',
			app.app
		),
		...(expanded
			? Array.match(app.routes, {
					onEmpty: () => [
						fact<never>(system, theme, {
							color: palette.ink2,
							id: `${app.id}:none`,
							name: app.pinned ?? TRACE_WORDS.noRuns(screen.range)
						})
					],
					onNonEmpty: routes =>
						Array.map(routes, route => listedRoute(screen, theme, route, shown, `${app.id}:${route.id}`))
				})
			: [])
	]
}

function waiting(key: string, title: string, count: number) {
	return section<never>(
		system,
		key,
		title,
		Array.makeBy(count, index => placeholder<never>(system, `${key}:${index}`))
	)
}

// The same pinned routes on both sides of a fold.
function overviewRows(screen: ScopeScreen, theme: Theme, shown: Option.Option<string>) {
	const loading = PaneRead.is('Loading')(screen.overviewRead)
	const heat = Option.getOrElse(screen.heat, () => ({bars: [], label: 'Peak'}))

	return [
		section<never>(system, 'heat', heat.label, [
			Option.isNone(screen.heat)
				? placeholder<never>(system, 'strip', [Modifier.cases.frame.make({height: Option.some(36)})])
				: MirrorChart<never>({
						down: [],
						history: true,
						readouts: [],
						slots: SLOTS,
						span: screen.range,
						ticks: [],
						up: durationPoints(heat, {
							progress: iphonePalettes[theme.scheme].ink2,
							warning: iphonePalettes[theme.scheme].error
						})
					})
						.key('strip')
						.prop('modifiers', [
							Modifier.cases.frame.make({height: Option.some(36)}),
							Modifier.cases.accessibilityLabel.make({label: heat.label})
						])
		]),
		loading
			? waiting('attention', 'Routes', 1)
			: Array.isReadonlyArrayNonEmpty(screen.look) &&
				section<never>(
					system,
					'attention',
					'Routes',
					Array.map(screen.look, item => listedRoute(screen, theme, item, shown)),
					{count: screen.look.length}
				),
		loading
			? waiting('slowest', 'Slowest routes', 3)
			: Array.isReadonlyArrayNonEmpty(screen.slowest) &&
				section<never>(
					system,
					'slowest',
					'Slowest routes',
					Array.map(screen.slowest, item => listedRoute(screen, theme, item, shown, `slowest:${item.id}`))
				),
		loading || (PaneRead.is('Loading')(screen.historyRead) && Array.isReadonlyArrayEmpty(screen.apps))
			? waiting('apps', 'Apps', 4)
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
				const line = logRow(theme.scheme, {
					id: `log:${log.id}`,
					level: log.level,
					message: `${filter.prefix(log)}${logSummary(log.message, log.level)}`,
					time: inZone(log.time, 'second')
				})
				return Option.match(log.trace, {
					onNone: () => line,
					onSome: trace =>
						screen.logTarget(
							system
								.Button<never>()
								.key(`log:${log.id}`)
								.prop('modifiers', [
									Modifier.cases.buttonStyle.make({style: 'plain'}),
									Modifier.cases.tag.make({tag: `log:${log.id}`}),
									Modifier.cases.rowAnchor.make({key: `log:${log.id}`, selects: Option.some(`log:${log.id}`)})
								])
								.children(line),
							'buttonPress',
							log.id,
							trace,
							log.span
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

// Keep the app filter with its rows, including in an empty range. The time switch stays above the list.
export function sectionList(
	screen: ScopeScreen,
	theme: Theme,
	filter: BrowserParts,
	layout: {readonly beside: boolean}
) {
	const selected = shownItem<string>({
		beside: layout.beside,
		chosen: screen.selection.id,
		opensOn: Option.map(screen.activeRow, Struct.get('id'))
	})
	const rows = {
		logs: () => logRows(screen, theme, filter),
		metrics: () => metricList(screen, theme, filter),
		overview: () => overviewRows(screen, theme, selected)
	}[screen.section]()
	return list<never>(system, {
		grouped: true,
		key: screen.section,
		rows: [
			...Option.toArray(
				Option.map(Option.fromUndefinedOr(screen.pick), pick =>
					toolbarControl<never>(system, pickMenu(pick), pick.choose, {neutral: true})
				)
			),
			...rows
		],
		selection: {
			id: screen.section === 'logs' ? Option.map(screen.log, id => `log:${id}`) : selected,
			select: screen.chosen
		}
	})
}
