import {Array, Duration, Number, Function, Option, Predicate, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {NOT_FOUND, countFormat, durationOf} from '@deslop/components/format'
import {iconModifiers, titledLabel} from '@deslop/components/native/commands'
import {MirrorChart, historyTicks} from '@deslop/components/native/mirror'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {MONO_LINE, fact, linkRow, list, meter, row, rowAction, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {listMessage, placeholder, unavailable} from '@deslop/components/native/states'
import {NO_SEPARATOR, neutralTint, system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {READY} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'

import type {ScopeScreen} from '#app'
import {appPageOf, viewOf} from '#reads'

import {SLOTS, type Hour} from '#activity/contract.ts'
import {appTile} from '#activity/iphone.ts'
import {
	appFigures,
	appTitle,
	durationPoints,
	figuresLine,
	operationFigures,
	FIGURE_WORDS,
	STATE_INFO,
	type Figures,
	type HistoryRow,
	ALL_APPS
} from '#activity/shared.ts'
import {operationLine} from '#directory/screen.ts'
import {logResults, logRow, metricResults} from '#list/iphone.ts'
import {directorySource, parentSearch} from '#operations/screen.ts'
import {MODE_LABELS, MODES, type BrowserParts} from '#search/screen.ts'
import {DiagnosticRead, SpanLocator, type TraceSpan} from '#telemetry/contract.ts'
import {logRows, spanDetail, spanFailureText} from '#telemetry/screen.ts'
import {spanRows} from '#traces/iphone.ts'
import {SPAN_STATES, TRACE_WORDS, milliseconds, type Disclosures} from '#traces/screen.ts'

type Ready = Extract<ScopeScreen['detail'], {state: 'ready'}>

function unavailableColumn(options: Parameters<typeof unavailable<never>>[1]) {
	return {content: () => unavailable<never>(system, options), read: READY, title: ''} satisfies ColumnOptions<never>
}

// The entries read so far, oldest first, in the one log row; the last row holds the place of the next page and reads it once it comes on screen, and keeps earlier entries while reconnecting.
function logs(screen: ScopeScreen, theme: Theme, page: ReturnType<typeof logRows>, options: {span?: string} = {}) {
	if (!Array.isReadonlyArrayNonEmpty(page.entries) && Predicate.isUndefined(page.problem)) return []
	const key = options.span ?? 'trace'
	// The next page's place, a placeholder row that reads it once it comes on screen.
	const more = placeholder<never>(system, `more:${key}:${page.pages}`, [Modifier.cases.onAppear.make({})])
	return [
		...Array.map(page.entries, log =>
			fact<never>(
				system,
				theme,
				logRow(theme.scheme, {id: `${key}:${log.id}`, level: log.level, message: log.text, time: log.time})
			)
		),
		page.more &&
			(Predicate.isUndefined(options.span)
				? screen.logPage(more, 'globalEvent', 'trace')
				: screen.disclosures.more(more, 'globalEvent', options.span)),
		Predicate.isNotUndefined(page.problem) &&
			fact<never>(system, theme, {
				color: iphonePalettes[theme.scheme].ink2,
				id: `notice:${key}:${page.pages}`,
				name: page.problem
			})
	]
}

// What an empty detail says: no runs in the range for a known operation, an unknown chosen name, else nothing.
function emptyDetail(screen: ScopeScreen) {
	if (Option.isSome(screen.operationHeading)) {
		return unavailableColumn({symbol: 'list.bullet', title: TRACE_WORDS.noRuns(screen.range)})
	}
	if (Option.isSome(screen.selection.id)) {
		return unavailableColumn({
			cause: 'Choose another operation from the app timeline.',
			symbol: 'questionmark.folder',
			title: NOT_FOUND
		})
	}
	return {content: Function.constUndefined, read: READY, title: ''}
}

function runs(screen: ScopeScreen, theme: Theme, heading: Option.Option.Value<ScopeScreen['operationHeading']>) {
	if (screen.detail.state === 'unavailable' && Array.isReadonlyArrayEmpty(screen.runs)) {
		return {content: Function.constUndefined, read: screen.detailRead, title: heading.name}
	}
	if (Array.isReadonlyArrayEmpty(screen.runs)) return emptyDetail(screen)
	const longest = Array.reduce(screen.runs, 1, (time, item) => Number.max(time, item.ms))
	// Beside the apps the runs have their own way back to the timeline they were opened from, as the web's Back link does; the iPhone names it as the system's back does, by where it lands: the app, whose operations it opens, else All apps.
	const back = parentSearch(screen.route.search, {dismissed: false})
	const parent = appPageOf(back) ? Option.match(back.source, {onNone: () => ALL_APPS, onSome: appTitle}) : ALL_APPS
	return {
		accessory: screen.selection.back(
			system
				.Button<never>()
				.prop('label', parent)
				.prop('systemImage', 'chevron.backward')
				.prop('modifiers', [...iconModifiers(parent), neutralTint]),
			'buttonPress'
		),
		content: () =>
			list<never>(system, {
				key: 'runs',
				rows: [
					// Newest first, as the screen orders them, each told apart by when it ran, what failed in it and how long it took; only a failed one is marked.
					section<never>(
						system,
						'runs',
						'Runs',
						Array.map(screen.runs, item => {
							const failed = item.state === SPAN_STATES.failed
							return linkRow<never>(
								system,
								theme,
								{
									chip: failed ? {label: item.state.label, state: 'error'} : undefined,
									figures: meter<never>(system, theme.scheme, item.ms / longest, {
										label: item.duration,
										modifiers: [
											Modifier.cases.frame.make({maxWidth: Option.some(Infinity)}),
											Modifier.cases.accessibilityHidden.make({hidden: true})
										],
										...(failed && {tone: 'error'})
									}),
									id: item.id,
									label: item.label,
									name: item.age,
									opens: 'inside',
									subtitle: String.isEmpty(item.detail) ? undefined : item.detail,
									subtitleMono: true,
									value: item.duration
								},
								el => screen.selection.select(el, 'buttonPress', item.id)
							)
						}),
						{count: screen.runs.length}
					)
				]
			}),
		place: screen.defaultId,
		read: READY,
		subtitle: operationLine(heading),
		title: heading.name
	} satisfies ColumnOptions<never>
}

function spanDetails(
	screen: ScopeScreen,
	theme: Theme,
	span: TraceSpan,
	page: NonNullable<ReturnType<Disclosures['page']>>
) {
	const key = SpanLocator.key(span)
	const fields = spanDetail(
		span,
		Option.getOrElse(page.attributes, () => ({}))
	).fields
	const cause = span.status === 'ok' ? undefined : spanFailureText(span, page.attributes)
	const missing = Option.exists(AsyncResult.value(page.result), DiagnosticRead.isAnyOf(['Missing']))
	return [
		// Why it failed, in the error's ink, then where it started on the trace's clock.
		Predicate.isNotUndefined(cause) &&
			fact<never>(system, theme, {
				color: iphonePalettes[theme.scheme].error,
				id: `cause:${key}`,
				name: Option.getOrElse(cause.error, Function.constant(SPAN_STATES.failed.label)),
				subtitle: Option.getOrUndefined(cause.detail),
				wrap: true
			}),
		fact<never>(system, theme, {
			id: `start:${key}`,
			name: 'Start',
			value: `+${milliseconds(Duration.toMillis(span.offsetMs))}`
		}),
		AsyncResult.isInitial(page.result) && placeholder<never>(system, `loading:${key}`),
		missing &&
			fact<never>(system, theme, {
				color: iphonePalettes[theme.scheme].ink2,
				id: `missing:${key}`,
				name: TRACE_WORDS.spanMissing
			}),
		...Array.map(fields, field => {
			const id = `${key}:${field.id}`
			const url = field.url
			if (Predicate.isUndefined(url)) {
				return fact<never>(system, theme, {id, name: field.label, subtitle: field.full, subtitleMono: true, wrap: true})
			}
			return linkRow<never>(
				system,
				theme,
				{
					id,
					label: `${field.label}, ${field.value}`,
					name: field.label,
					opens: 'outside',
					subtitle: field.value,
					subtitleMono: true,
					wrap: true
				},
				el => screen.openLink(el, 'buttonPress', url)
			)
		}),
		...logs(screen, theme, logRows(Option.some(page)), {span: key})
	]
}

function waterfall(screen: ScopeScreen, theme: Theme, ready: Ready) {
	const entries = logs(screen, theme, ready.logs)
	return list<never>(system, {
		key: `${ready.traceId}:${ready.page}`,
		rows: [
			Array.isReadonlyArrayEmpty(ready.chart.rows)
				? listMessage<never>(system, {symbol: 'list.bullet', title: TRACE_WORDS.noSpans})
				: section<never>(
						system,
						'waterfall',
						'',
						spanRows(screen, ready, theme, (span, page) => spanDetails(screen, theme, span, page))
					),
			Array.isReadonlyArrayNonEmpty(entries) && section<never>(system, 'trace-logs', TRACE_WORDS.traceLogs, entries)
		]
	})
}

// An app's hour in three figures, calls, p95 and failures, each over its minutes, as the web's strip draws them.
function figureBand(theme: Theme, figures: Figures) {
	const palette = iphonePalettes[theme.scheme]
	const failedInk = figures.failed > 0 ? [Modifier.cases.foregroundStyle.make({style: palette.error})] : []
	const tiles = [
		{
			color: palette.progress,
			label: FIGURE_WORDS.calls,
			points: figures.minutes.calls,
			value: countFormat.format(figures.calls)
		},
		{
			color: palette.progress,
			label: FIGURE_WORDS.p95,
			points: figures.minutes.p95,
			value: Option.match(figures.p95, {onNone: Function.constant('—'), onSome: durationOf})
		},
		{
			color: palette.error,
			label: FIGURE_WORDS.failed,
			points: figures.minutes.failed,
			value: countFormat.format(figures.failed)
		}
	]
	return system
		.Stack<never>()
		.key('figures')
		.prop('alignment', 'top')
		.prop('spacing', 12)
		.prop('modifiers', [NO_SEPARATOR])
		.children(
			Array.map(tiles, tile =>
				system
					.Column<never>()
					.key(tile.label)
					.prop('alignment', 'leading')
					.prop('spacing', 2)
					.prop('modifiers', [
						Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)}),
						Modifier.cases.accessibilityElement.make({children: 'ignore'}),
						Modifier.cases.accessibilityLabel.make({label: `${tile.label} ${tile.value}`})
					])
					.children(
						system
							.Text<never>()
							.prop('text', tile.label)
							.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('footnote')}), SECONDARY]),
						system
							.Text<never>()
							.prop('text', tile.value)
							.prop('modifiers', [
								Modifier.cases.font.make({
									design: Option.some('monospaced'),
									textStyle: Option.some('title3'),
									weight: Option.some('semibold')
								}),
								Modifier.cases.lineLimit.make({limit: 1}),
								...(tile.label === FIGURE_WORDS.failed ? failedInk : [])
							]),
						MirrorChart<never>({
							down: [],
							history: true,
							readouts: [],
							slots: SLOTS,
							span: 'hour',
							ticks: [],
							// Each minute against the busiest one.
							up: Array.flatMap(tile.points, (point, x) =>
								pipe(
									point,
									Option.filter(value => value > 0),
									Option.map(value => ({
										color: tile.color,
										x,
										y: value / Array.reduce(Array.getSomes(tile.points), 1, Number.max)
									})),
									Option.toArray
								)
							)
						}).prop('modifiers', [Modifier.cases.frame.make({height: Option.some(24)})])
					)
			)
		)
}

// An app or operation over the hour: its name on one line, what needs a look under it in the state's ink, else its calls and p95, and its runs on the shared axis under that, every chart as wide as the others.
function historyRow(item: HistoryRow, theme: Theme, hour: Option.Option<Hour>) {
	const palette = iphonePalettes[theme.scheme]
	const state = STATE_INFO[item.state]
	const flagged = state.tone !== 'healthy' && state.tone !== 'inactive'
	return row<never>(system, theme, {
		figures: MirrorChart<never>({
			down: [],
			history: true,
			readouts: [],
			slots: SLOTS,
			span: 'hour',
			ticks: [],
			up: durationPoints(item, palette)
		}).prop('modifiers', [
			Modifier.cases.frame.make({height: Option.some(42)}),
			Modifier.cases.frame.make({maxWidth: Option.some(Infinity)}),
			Modifier.cases.accessibilityHidden.make({hidden: true})
		]),
		id: item.id,
		label: item.label,
		mark: String.startsWith(item.id, 'app:') ? appTile(system, theme.scheme, item.app) : undefined,
		name: item.name,
		subtitle: flagged
			? state.label
			: pipe(
					hour,
					Option.flatMap(found =>
						Predicate.hasProperty(item, 'key')
							? pipe(
									Array.findFirst(found.apps, app => app.name === item.app),
									Option.flatMap(app =>
										Array.findFirst(app.operations, op => op.name === item.key.name && op.runtime === item.key.runtime)
									),
									Option.map(op => operationFigures(found, op))
								)
							: appFigures(found, item.app)
					),
					Option.map(figuresLine),
					Option.getOrUndefined
				),
		subtitleColor: flagged ? palette[state.tone] : undefined
	})
}

function timeline(screen: ScopeScreen, theme: Theme) {
	const rows: readonly HistoryRow[] = screen.history?.rows ?? []
	const midpoint = screen.history?.midpoint ?? ''
	const hour = Option.fromUndefinedOr(screen.hour.data)
	const band = pipe(
		Option.all({app: Option.fromUndefinedOr(screen.appPage), hour}),
		Option.flatMap(found => appFigures(found.hour, found.app)),
		Option.map(figures => section<never>(system, 'figures', '', figureBand(theme, figures)))
	)
	return list<never>(system, {
		key: 'history',
		rows: [
			...Option.toArray(band),
			// A replayed incident's hour, and the way back to the live one.
			!screen.hour.live &&
				fact<never>(system, theme, {
					action: rowAction<never>(
						system,
						{disabled: false, label: TRACE_WORDS.live, symbol: 'dot.radiowaves.left.and.right'},
						el => screen.live(el, 'buttonPress')
					),
					id: 'replay',
					name: screen.hour.title ?? ''
				}),
			Array.isReadonlyArrayEmpty(rows)
				? listMessage<never>(system, {symbol: 'list.bullet', title: TRACE_WORDS.noRuns('1h')})
				: section<never>(system, 'history', '', [
						...Array.map(rows, item => historyRow(item, theme, hour)),
						// The hour's clock under every chart, once, and the duration the dashed midline marks.
						system
							.Column<never>()
							.key('axis')
							.prop('alignment', 'leading')
							.prop('spacing', 4)
							.prop('modifiers', [NO_SEPARATOR])
							.children(
								historyTicks(screen.history?.axis ?? []),
								!String.isEmpty(midpoint) &&
									system.Text<never>().prop('text', `Midline ${midpoint}`).prop('modifiers', [MONO_LINE, SECONDARY])
							)
					])
		],
		selection: {id: Option.none(), select: screen.chosen}
	})
}

// A trace or metric opened from an app's logs or metrics goes back to them by name, in the column's place, as the web's Back link does.
export function viewBack(screen: ScopeScreen) {
	const back = parentSearch(screen.route.search, {dismissed: false})
	const view = viewOf(back)
	if (view === 'operations' || Option.isNone(directorySource(back))) return undefined
	return {label: MODE_LABELS[view], press: screen.selection.back}
}

// The All apps overview, else what was opened: a trace, an operation's runs, or nothing yet.
function openedDetail(screen: ScopeScreen, theme: Theme) {
	if (screen.overviewActive) {
		return {
			content: () => timeline(screen, theme),
			place: 'overview',
			read: screen.hour.read,
			subtitle: screen.hour.title,
			title: ALL_APPS
		}
	}
	const heading = Option.getOrUndefined(screen.operationHeading)
	const found = screen.detail
	const accessory =
		screen.tracePage &&
		Option.isSome(screen.route.search.operation) &&
		screen.selection.back(
			system
				.Button<never>()
				.prop('modifiers', [Modifier.cases.accessibilityLabel.make({label: 'Runs'}), neutralTint])
				.children(titledLabel<never>(system, 'Runs', Option.some('list.bullet'))),
			'buttonPress'
		)
	if (found.state === 'ready') {
		return {
			accessory,
			back: viewBack(screen),
			content: () => waterfall(screen, theme, found),
			place: `${found.traceId}:${found.page}`,
			read: screen.detailRead,
			subtitle: found.heading.subtitle,
			title: found.heading.title
		}
	}
	if (!screen.tracePage && Predicate.isNotUndefined(heading)) return runs(screen, theme, heading)
	if (found.state === 'empty') return emptyDetail(screen)
	return {
		accessory,
		back: viewBack(screen),
		content: Function.constUndefined,
		place: Option.getOrUndefined(screen.route.search.trace),
		read: screen.detailRead,
		title: screen.tracePage ? 'Trace' : (heading?.name ?? '')
	}
}

// An app's views, opened from the home: its runs over the hour under the calls · p95 · failed strip, its logs as its search finds them, or its metrics, one tap apart in the switch under its title. Anything opened from them, a trace or a metric, takes the column instead.
export function detail(screen: ScopeScreen, theme: Theme, filter: BrowserParts) {
	const shown =
		Option.isNone(screen.route.search.trace) &&
		Option.isNone(screen.route.search.metric) &&
		filter.mode !== 'operations'
	return pipe(
		directorySource(screen.route.search),
		Option.filter(() => Predicate.isNotUndefined(screen.appPage) || shown),
		Option.match({
			onNone: () => openedDetail(screen, theme),
			onSome: app =>
				({
					...{
						logs: {
							content: () => list<never>(system, {key: `logs:${app}`, rows: logResults(screen, theme, filter)}),
							notice: filter.notice,
							read: READY
						},
						metrics: {
							content: () =>
								list<never>(system, {
									key: `metrics:${app}`,
									rows: metricResults(screen, theme, filter),
									selection: {id: Option.none(), select: screen.chosen}
								}),
							read: screen.metricsRead
						},
						operations: {content: () => timeline(screen, theme), read: screen.hour.read, subtitle: screen.hour.title}
					}[filter.mode],
					place: `${filter.mode}:${app}`,
					title: appTitle(app),
					views: {
						choose: filter.choosePage,
						items: Array.map(MODES, mode => ({id: mode.id, label: mode.label, symbol: mode.symbol})),
						selected: filter.mode
					}
				}) satisfies ColumnOptions<never>
		})
	)
}
