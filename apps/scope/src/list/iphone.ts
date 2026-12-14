import {Array, Function, Option, Order, Predicate, Record, String, Struct, pipe} from 'effect'

import {countFormat, inZone} from '@deslop/components/format'
import type {Press, SFSymbol} from '@deslop/components/model'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState, boardAxis} from '@deslop/components/native/mirror'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {disclosureRow, linkRow, list, row, rowAction, section} from '@deslop/components/native/pane'
import type {Content} from '@deslop/components/native/pane'
import {listMessage, loadingSection, searching} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {PaneRead, shownItem} from '@deslop/components/panes'
import {IPHONE_MARK, iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import type {ScopeScreen} from '#app'

import {appTile, failedBadge, homeChart} from '#activity/iphone.ts'
import {boardOfActivity} from '#activity/screen.ts'
import {metricRows} from '#metrics/screen.ts'
import type {MetricRow} from '#metrics/screen.ts'
import {operationGroups} from '#operations/screen.ts'
import type {OperationRow} from '#operations/screen.ts'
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

// The Runs and p95 columns' widths and the gap between columns, which the head and every row share.
const RUNS_WIDTH = 43
const P95_WIDTH = 58
const COLUMN_GAP = 8

// The gap between a row's mark and its text, as every system row draws it.
const MARK_GAP = 12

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
function metricRow(theme: Theme, metric: MetricRow, apps: readonly string[]) {
	return row<never>(system, theme, {
		color: metric.failing ? iphonePalettes[theme.scheme].error : undefined,
		id: metric.id,
		mark: appTile(system, theme.scheme, metric.app, apps),
		name: metric.failing ? `Failed · ${metric.name}` : metric.name,
		subtitle: metric.kind,
		value: metric.value
	})
}

// The apps that report metrics, in name order, which pick each metric's mark colour.
function metricApps(screen: ScopeScreen) {
	return pipe(screen.metrics?.metrics ?? [], Array.map(Struct.get('app')), Array.dedupe, Array.sort(Order.String))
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
	const apps = metricApps(screen)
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
					Array.map(group[1], metric => metricRow(theme, metric, apps))
				)
			)
		)
	]
}

// A figure in the Runs or p95 column, trailing in a width every row shares, so the columns align.
function column(text: string, width: number, options: {readonly header: boolean}) {
	return system
		.Text<never>()
		.prop('text', text)
		.prop('modifiers', [
			Modifier.cases.font.make({textStyle: Option.some(options.header ? 'footnote' : 'subheadline')}),
			...(options.header ? [SECONDARY] : []),
			Modifier.cases.monospacedDigit.make({}),
			Modifier.cases.lineLimit.make({limit: 1}),
			Modifier.cases.frame.make({alignment: Option.some('trailing'), minWidth: Option.some(width)})
		])
}

// A group of operations under its name and count, with the Runs and p95 columns over their figures. At accessibility sizes each row names its own figures instead.
function groupSection(theme: Theme, group: {readonly key: string; readonly title: string}, rows: Content<never>) {
	const name = system.Text<never>().prop('text', group.title)
	return system
		.Section<never>()
		.key(group.key)
		.children(
			system
				.Slot<never>()
				.prop('name', 'header')
				.children(
					theme.large
						? name
						: system
								.Stack<never>()
								.prop('spacing', COLUMN_GAP)
								.children(
									name,
									system.Spacer<never>().prop('minLength', 0),
									column('Runs', RUNS_WIDTH, {header: true}).prop('modifiers', [
										Modifier.cases.accessibilityHidden.make({hidden: true})
									]),
									column('p95', P95_WIDTH, {header: true}).prop('modifiers', [
										Modifier.cases.accessibilityHidden.make({hidden: true})
									])
								)
				),
			system.Slot<never>().prop('name', 'content').children(rows)
		)
}

// One operation, which the list's selection opens: its app's mark, its name with its app and failed runs below, then its runs and p95 in the shared columns. VoiceOver reads every column by name. At accessibility sizes the figures go on their own line under the app.
function operationRow(
	theme: Theme,
	operation: OperationRow,
	options: {readonly apps: readonly string[]; readonly nested: boolean}
) {
	// Under its app's disclosure a row needs neither the app's mark nor its name.
	const mark = !options.nested && appTile(system, theme.scheme, operation.key.app, options.apps)
	const name = system
		.Text<never>()
		.prop('text', operation.title)
		.prop('modifiers', [
			Modifier.cases.font.make({textStyle: Option.some('subheadline'), weight: Option.some('medium')}),
			...(theme.large ? [] : [Modifier.cases.lineLimit.make({limit: 2})])
		])
	const app = system
		.Stack<never>()
		.prop('spacing', 6)
		.children(
			!options.nested &&
				system
					.Text<never>()
					.prop('text', operation.app)
					.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('caption')}), SECONDARY]),
			operation.failed && failedBadge(system, theme.scheme, operation.failures)
		)
	const modifiers = [
		Modifier.cases.tag.make({tag: operation.id}),
		Modifier.cases.contentShape.make({shape: 'rectangle'}),
		Modifier.cases.accessibilityLabel.make({label: operation.label}),
		// A nested row starts under its group's name: the mark and the gap after it.
		...(options.nested ? [Modifier.cases.padding.make({leading: Option.some(IPHONE_MARK.size + MARK_GAP)})] : [])
	]
	if (theme.large) {
		return system
			.Column<never>()
			.key(operation.id)
			.prop('alignment', 'leading')
			.prop('spacing', 4)
			.prop('modifiers', modifiers)
			.children(
				mark,
				name,
				app,
				system
					.Text<never>()
					.prop('text', `${operation.runs} runs · p95 ${operation.p95}`)
					.prop('modifiers', [
						Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
						Modifier.cases.monospacedDigit.make({})
					])
			)
	}
	return system
		.Stack<never>()
		.key(operation.id)
		.prop('spacing', COLUMN_GAP)
		.prop('modifiers', modifiers)
		.children(
			system
				.Stack<never>()
				.prop('spacing', MARK_GAP)
				.children(mark, system.Column<never>().prop('alignment', 'leading').prop('spacing', 2).children(name, app)),
			system.Spacer<never>().prop('minLength', 0),
			column(operation.runs, RUNS_WIDTH, {header: false}),
			column(operation.p95, P95_WIDTH, {header: false})
		)
}

// One app's healthy operations behind its disclosure, which says how many it holds; an open group lists its first few and a row for the rest.
function healthyRows(
	screen: ScopeScreen,
	theme: Theme,
	group: ReturnType<typeof operationGroups>['healthy'][number],
	apps: readonly string[]
) {
	const count = countFormat.format(group.count)
	return [
		disclosureRow<never>(
			system,
			theme,
			{
				id: `group:${group.app}`,
				label: `${group.app}, ${count} operations`,
				mark: appTile(system, theme.scheme, group.app, apps),
				name: group.app,
				open: group.open,
				value: count
			},
			el => screen.toggleGroup(el, 'buttonPress', group.app)
		),
		...Array.map(group.rows, operation => operationRow(theme, operation, {apps, nested: true})),
		group.hidden > 0 &&
			screen
				.toggleGroup(system.Button<never>(), 'buttonPress', `all:${group.app}`)
				.key(`more:${group.app}`)
				.prop('label', `${countFormat.format(group.hidden)} more`)
				.prop('modifiers', [Modifier.cases.padding.make({leading: Option.some(IPHONE_MARK.size + MARK_GAP)})])
	]
}

// The operations the search names: the failing ones on their own, then each app's healthy ones behind its disclosure, closed unless it holds the open operation or was opened; `before` and `after` are the rows that stand over and under the chart.
function operationRows(screen: ScopeScreen, theme: Theme, filter: BrowserParts) {
	// Keep search and the chart in place through the first read.
	if (PaneRead.is('Loading')(screen.listRead)) return {after: [loadingSection<never>(system, 'operations')], before: []}
	const query = pipe(filter.value, String.trim, String.toLowerCase)
	const operations = Array.filter(screen.operations, operation =>
		String.includes(String.toLowerCase(`${operation.app} ${operation.title}`), query)
	)
	const apps = pipe(screen.apps, Array.map(Struct.get('name')), Array.sort(Order.String))
	const searched = String.isNonEmpty(query)
	const groups = operationGroups(operations, {
		active: Option.fromUndefinedOr(screen.defaultId),
		searched,
		toggled: screen.toggled
	})
	const notice = screen.overviewNotice ?? (searched ? undefined : screen.activityNotice)
	return {
		// A search lists only the operations it finds, under the range alone.
		after: [
			Array.isReadonlyArrayNonEmpty(groups.failing) &&
				groupSection(
					theme,
					{key: 'failing', title: `Failing · ${countFormat.format(groups.failing.length)}`},
					Array.map(groups.failing, operation => operationRow(theme, operation, {apps, nested: false}))
				),
			Array.isReadonlyArrayNonEmpty(groups.healthy) &&
				groupSection(
					theme,
					{key: 'healthy', title: `Healthy · ${countFormat.format(groups.healthyCount)}`},
					Array.flatMap(groups.healthy, group => healthyRows(screen, theme, group, apps))
				),
			Predicate.isUndefined(notice) &&
				Array.isReadonlyArrayEmpty(operations) &&
				listMessage<never>(system, {
					symbol: 'magnifyingglass',
					title: searched ? `No Results for “${String.trim(filter.value)}”` : 'No runs in this range'
				})
		],
		before: Predicate.isUndefined(notice) ? [] : [retryRow(theme, notice, screen.retry)]
	}
}

// The home: the range's runs with the range in their header and their chart under them, then the failing operations and each app's healthy ones behind its disclosure, with their runs and p95. Its search finds operations by name, metrics by name, or log entries by their text, under the range alone. Beside the detail, the row the detail shows is selected from the first frame. The operations never wait for the runs: the chart's place is held, then drawn, with the rows already usable; only what the chosen mode lists is built, and a finger on the chart redraws the chart alone.
export function home(
	h: PhoneHost,
	screen: ScopeScreen,
	theme: Theme,
	filter: BrowserParts,
	layout: {readonly beside: boolean}
) {
	const drawn = pipe(
		Option.fromUndefinedOr(screen.activity),
		Option.filter(() => filter.mode === 'operations'),
		Option.map(activity => {
			const drawing = boardOfActivity(activity, theme.scheme)
			return {board: drawing.board, chart: {...boardAxis(drawing.board, screen.activityRange), ...drawing.bars.total}}
		})
	)
	const searched = String.isNonEmpty(String.trim(filter.value))
	const operations = filter.mode === 'operations' ? Option.some(operationRows(screen, theme, filter)) : Option.none()
	const logs = filter.mode === 'logs' ? logResults(screen, theme, filter) : []
	const metrics = filter.mode === 'metrics' ? metricResults(screen, theme, filter) : []
	// One board state in every mode and read, so the list is the same element when the runs arrive and its search keeps the keyboard.
	return BoardState(h, {
		key: 'board',
		props: {
			first: Option.match(drawn, {onNone: Function.constant(0), onSome: found => found.board.first}),
			span: screen.activityRange
		},
		view: state =>
			list<never>(system, {
				key: 'home',
				rows: Option.match(operations, {
					onNone: () => [
						homeChart(system, screen, theme, {drawn, shown: false, state}),
						...(filter.mode === 'logs' ? logs : metrics)
					],
					onSome: found => [
						...found.before,
						homeChart(system, screen, theme, {drawn, shown: !searched, state}),
						...found.after
					]
				}),
				search: {
					host: h,
					input: filter.input,
					prompt: PROMPTS[filter.mode],
					query: filter.value,
					scopes: {choose: filter.chooseMode, options: MODES, selected: filter.mode}
				},
				selection: {
					id: shownItem<string>({
						beside: layout.beside,
						chosen: screen.selection.id,
						opensOn: Option.fromUndefinedOr(screen.defaultId)
					}),
					select: screen.chosen
				}
			})
	})
}
