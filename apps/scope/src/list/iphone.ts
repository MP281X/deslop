import {Array, Filter, Number, Option, Order, Record, Schema, String, pipe} from 'effect'

import {compactCountFormat, inZone} from '@deslop/components/format'
import type {SFSymbol} from '@deslop/components/model'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState} from '@deslop/components/native/mirror'
import {Modifier} from '@deslop/components/native/modifiers'
import {chartCell, linkRow, list, row, section} from '@deslop/components/native/pane'
import type {Content} from '@deslop/components/native/pane'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import {LogoTile} from '@deslop/components/native/tile'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {ScopeScreen} from '#app'

import {appTile, boardChart} from '#activity/iphone.ts'
import {boardOfActivity, indexOf, runsUnit} from '#activity/screen.ts'
import {metricRows} from '#metrics/screen.ts'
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

// One state in the middle of the list, for what the search or the range has nothing of.
function none(title: string, symbol: SFSymbol) {
	return unavailable<never>(system, {symbol, title})
		.key('none')
		.prop('modifiers', [Modifier.cases.listRowBackground.make({color: '#00000000'})])
}

// The colour of the levels that need him.
function toneOf(scheme: Scheme, level: LogLevel) {
	if (level === 'error') return Option.some(palettes[scheme].error)
	if (level === 'warn') return Option.some(palettes[scheme].warning)
	return Option.none()
}

// What the log search found, newest first: an entry with a trace opens it; one without says all it has in its row.
function logResults(screen: ScopeScreen, scheme: Scheme, filter: BrowserParts) {
	const palette = palettes[scheme]
	const query = String.trim(filter.value)
	if (String.isEmpty(query)) return []
	if (filter.failed) return [none('Couldn’t Search Logs', 'exclamationmark.triangle')]
	if (!filter.loading && Array.isReadonlyArrayEmpty(filter.rows)) {
		return [none(`No Results for “${query}”`, 'magnifyingglass')]
	}
	return [
		section<never>(
			system,
			'logs',
			'',
			Array.map(filter.rows, log => {
				const color = Option.getOrUndefined(toneOf(scheme, log.level))
				const options = {
					color,
					id: `log:${log.id}`,
					mark: LogoTile<never>(system, {scheme, symbol: LEVELS[log.level], tint: color ?? palette.secondary}),
					name: log.message,
					value: inZone(log.time, 'second'),
					wrap: true
				}
				return Option.match(log.trace, {
					onNone: () => row<never>(system, options),
					onSome: trace =>
						linkRow<never>(system, {...options, opens: 'inside'}, el =>
							screen.logTarget(el, 'buttonPress', trace, log.span)
						)
				})
			})
		)
	]
}

// The metrics the range holds, grouped by app, the failing ones first; a row opens its chart, facts and labels.
function metricResults(screen: ScopeScreen, scheme: Scheme, filter: BrowserParts) {
	const palette = palettes[scheme]
	const metrics = metricRows(Option.fromUndefinedOr(screen.metrics), filter.value)
	if (Array.isReadonlyArrayEmpty(metrics)) return [none('No Metrics in This Time Frame', 'chart.bar')]
	const apps = pipe(
		screen.metrics?.metrics ?? [],
		Array.map(metric => metric.app),
		Array.dedupe,
		Array.sort(Order.String)
	)
	return pipe(
		metrics,
		Array.groupBy(metric => metric.app),
		Record.toEntries,
		Array.map(group =>
			section<never>(
				system,
				`metric:${group[0]}`,
				String.capitalize(group[0]),
				Array.map(group[1], metric =>
					linkRow<never>(
						system,
						{
							color: metric.failing ? palette.error : undefined,
							id: `metric:${metric.app}:${metric.name}`,
							mark: appTile(system, scheme, metric.app, apps),
							name: metric.name,
							opens: 'inside',
							subtitle: metric.series > 1 ? `${metric.series} label sets` : undefined,
							value: metric.value
						},
						el => screen.openMetric(el, 'buttonPress', {app: metric.app, name: metric.name})
					)
				)
			)
		)
	)
}

// The search's prompt and rows follow the chosen mode; the operations are what it shows when it names no other.
function resultsOf(screen: ScopeScreen, scheme: Scheme, filter: BrowserParts, operations: Content<never>) {
	if (filter.mode === 'logs') return logResults(screen, scheme, filter)
	if (filter.mode === 'metrics') return metricResults(screen, scheme, filter)
	return operations
}

// The home: the operations that failed, the range, the runs over it as one chart, then every other operation of each app with its runs. Its search finds operations by name, or log entries by their text.
export function home(h: PhoneHost, screen: ScopeScreen, scheme: Scheme, filter: BrowserParts) {
	const palette = palettes[scheme]
	const apps = pipe(
		screen.apps,
		Array.map(app => app.name),
		Array.sort(Order.String)
	)
	const query = pipe(filter.value, String.trim, String.toLowerCase)
	const range = {
		// The toolbar's choice carries the range as `range:`.
		choose: ((el, event, idOf) =>
			screen.toolbar.choose(el, event, payload =>
				pipe(
					idOf(payload),
					Option.filter(Schema.is(TimeFrame)),
					Option.map(id => `range:${id}`)
				)
			)) satisfies ScopeScreen['toolbar']['choose'],
		ranges: TimeFrame.literals,
		selected: screen.range
	}
	const [failed, calm] = pipe(
		screen.operations,
		Array.filter(operation => String.includes(String.toLowerCase(operation.title), query)),
		Array.partition(Filter.fromPredicate(operation => operation.failed))
	)
	const answer = Array.map(failed, operation =>
		row<never>(system, {
			color: palette.error,
			id: operation.id,
			mark: appTile(system, scheme, operation.key.app, apps),
			name: operation.title,
			subtitle: Option.getOrUndefined(operation.hint),
			value: operation.failures
		})
	)
	const groups = pipe(
		calm,
		Array.groupBy(operation => operation.key.app),
		Record.toEntries
	)
	function rows(chart: Option.Option<ReturnType<typeof chartCell<never>>>) {
		// A search lists only the operations it finds, without the range and its chart.
		const top = String.isEmpty(query) ? [...Option.toArray(chart)] : []
		const operations = [
			Array.isReadonlyArrayNonEmpty(answer) && section<never>(system, 'answer', '', answer),
			...top,
			...Array.map(groups, group =>
				section<never>(
					system,
					`app:${group[0]}`,
					String.capitalize(group[0]),
					Array.map(group[1], operation =>
						row<never>(system, {id: operation.id, name: operation.title, value: operation.runs})
					)
				)
			),
			String.isNonEmpty(query) &&
				Array.isReadonlyArrayEmpty(failed) &&
				Array.isReadonlyArrayEmpty(calm) &&
				none('No Matching Operations', 'magnifyingglass')
		]
		return list<never>(system, {
			key: 'home',
			rows: resultsOf(screen, scheme, filter, operations),
			search: {
				host: h,
				input: filter.input,
				prompt: PROMPTS[filter.mode],
				query: filter.value,
				scopes: {choose: filter.chooseMode, options: MODES, selected: filter.mode}
			},
			selection: {id: screen.selection.id, select: screen.chosen}
		})
	}
	if (screen.activity === undefined) return rows(Option.none())
	const drawn = boardOfActivity(screen.activity, scheme)
	return BoardState(h, {
		key: 'board',
		props: {first: drawn.board.first, span: Option.some(screen.activityRange)},
		view: state => {
			// The moment a finger is on, else the whole range; a held chart is a picture of the range left, as on the web, so it names neither.
			const held = screen.activityUnread
			const moment = pipe(
				Option.filter(Option.fromUndefinedOr(state.slot), () => !held),
				Option.flatMap(slot => indexOf(drawn.board, slot)),
				Option.match({
					onNone: () => ({
						failures: Number.sumAll(Array.map(drawn.board.moments, found => found.failures)),
						runs: Number.sumAll(Array.map(drawn.board.moments, found => found.runs))
					}),
					onSome: index => drawn.board.moments[index] ?? {failures: 0, runs: 0}
				})
			)
			const chart = boardChart(drawn.board, screen.activityRange, drawn.bars.total)
			const cell = chartCell<never>(system, {
				chart: held ? {...chart, readouts: []} : chart,
				detail:
					!held && moment.failures > 0
						? {color: palette.error, text: `${compactCountFormat.format(moment.failures)} failed`}
						: undefined,
				pick: state.pick,
				range,
				total: Option.some({unit: runsUnit(moment.runs), value: held ? '—' : compactCountFormat.format(moment.runs)})
			})
			return rows(
				Option.some(
					held && cell !== false
						? cell.prop('modifiers', [
								Modifier.cases.disabled.make({disabled: true}),
								Modifier.cases.opacity.make({value: 0.4})
							])
						: cell
				)
			)
		}
	})
}
