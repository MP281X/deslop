import {Array, Function, Option, Order, String, pipe} from 'effect'

import {compactCountFormat} from '@deslop/components/format'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState} from '@deslop/components/native/mirror'
import {Modifier} from '@deslop/components/native/modifiers'
import {chartCell, fact, list, row, rowAction, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {neutralTint, system} from '@deslop/components/native/swift-ui'
import {READY} from '@deslop/components/panes'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {ScopeScreen} from '#app'

import {boardChart} from '#activity/iphone.ts'
import {boardOfActivity, indexOf, runsUnit} from '#activity/screen.ts'
import {logRow} from '#list/iphone.ts'
import type {LogScope, logRows} from '#telemetry/screen.ts'
import {spanRows} from '#traces/iphone.ts'

type Ready = Extract<ScopeScreen['detail'], {state: 'ready'}>
type Heading = Option.Option.Value<ScopeScreen['operationHeading']>

const SECONDARY = Modifier.cases.foregroundStyle.make({style: {hierarchical: 'secondary'}})
// Every detail chart's height.
const CHART_HEIGHT = 110

function unavailableColumn(options: Parameters<typeof unavailable<never>>[1]) {
	return {content: () => unavailable<never>(system, options), read: READY, title: ''} satisfies ColumnOptions<never>
}

// The entries read so far, oldest first, in the one log row; the last row holds the place of the next page and reads it once it comes on screen, or says the page failed, with Retry.
function logs(screen: ScopeScreen, scheme: Scheme, scope: LogScope, title: string, page: ReturnType<typeof logRows>) {
	if (!Array.isReadonlyArrayNonEmpty(page.entries) && !page.failed) return []
	return [
		section<never>(system, `logs:${scope}`, title, [
			...Array.map(page.entries, log =>
				fact<never>(system, logRow(scheme, {id: log.id, level: log.level, message: log.text, time: log.time}))
			),
			page.more &&
				screen.logPage(
					system
						.Column<never>()
						.key(`more:${page.pages}`)
						.prop('modifiers', [
							Modifier.cases.frame.make({maxWidth: Option.some(Infinity)}),
							Modifier.cases.onAppear.make({}),
							Modifier.cases.accessibilityLabel.make({label: 'Loading more logs'})
						])
						.children(system.Progress<never>()),
					'globalEvent',
					scope
				),
			page.failed &&
				row<never>(system, {
					action: rowAction<never>(system, {disabled: false, hue: palettes[scheme].accent.scope, label: 'Retry'}, el =>
						screen.retry(el, 'buttonPress')
					),
					color: palettes[scheme].error,
					id: `failed:${page.pages}`,
					name: 'Couldn’t load logs'
				})
		])
	]
}

// The runs of the operation, a failed one naming its failing span under its age; the list's own selection marks the one under the waterfall.
function runs(screen: ScopeScreen, scheme: Scheme) {
	if (!Array.isReadonlyArrayNonEmpty(screen.runs)) return false
	const palette = palettes[scheme]
	return section<never>(
		system,
		'runs',
		'Runs',
		Array.map(screen.runs, item =>
			row<never>(system, {
				color: Option.isSome(item.problem) ? palette.error : undefined,
				id: item.id,
				name: item.title,
				subtitle: item.line,
				value: Option.getOrUndefined(item.trailing)
			})
		)
	)
}

// The chosen span's failure and attributes under its name, and its logs, none of which selects: a tap leaves the run and span chosen.
function span(screen: ScopeScreen, scheme: Scheme, ready: Ready) {
	const palette = palettes[scheme]
	return [
		...Option.toArray(
			Option.map(ready.span, found =>
				section<never>(system, 'span', found.title, [
					...Option.toArray(
						Option.map(found.failure, error =>
							system
								.Column<never>()
								.key('failure')
								.prop('alignment', 'leading')
								.prop('spacing', 4)
								.prop('modifiers', [
									Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(10_000)})
								])
								.children(
									system
										.Text<never>()
										.prop('text', error.title)
										.prop('modifiers', [
											Modifier.cases.font.make({textStyle: Option.some('headline')}),
											Modifier.cases.foregroundStyle.make({style: palette.error})
										]),
									system
										.Text<never>()
										.prop('text', error.message)
										.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('body')})])
								)
						)
					),
					...Array.map(found.fields, field =>
						fact<never>(system, {
							action: Option.match(Option.fromUndefinedOr(field.url), {
								onNone: Function.constUndefined,
								onSome: url =>
									screen.openLink(
										system
											.Button<never>()
											.prop('label', field.value)
											.prop('systemImage', 'arrow.up.right')
											.prop('modifiers', [Modifier.cases.buttonStyle.make({style: 'plain'}), neutralTint]),
										'buttonPress',
										url
									)
							}),
							id: field.id,
							name: field.label,
							value: field.url === undefined ? field.value : undefined
						})
					)
				])
			)
		),
		...(ready.spanMissing
			? [
					section<never>(system, 'missing', '', [
						system
							.Text<never>()
							.key('missing')
							.prop('text', 'No kept span has this locator')
							.prop('modifiers', [SECONDARY])
					])
				]
			: []),
		...logs(screen, scheme, 'span', 'Logs', ready.spanLogs),
		...logs(screen, scheme, 'trace', 'Trace logs', ready.logs)
	]
}

// The operation's one figure block: its runs over the range, or in the moment a finger is on, its failures under them, over its own bars; an operation the board doesn't hold keeps the figure without bars.
function figure(
	screen: ScopeScreen,
	scheme: Scheme,
	heading: Heading,
	state: {readonly pick: Parameters<typeof chartCell<never>>[1]['pick']; readonly slot: Option.Option<number>}
) {
	const drawn = Option.map(Option.fromUndefinedOr(screen.activity), activity => boardOfActivity(activity, scheme))
	const index = Option.flatMap(drawn, found =>
		Array.findFirstIndex(
			found.board.rows,
			candidate =>
				candidate.app === heading.key.app &&
				candidate.name === heading.key.name &&
				candidate.runtime === heading.key.runtime
		)
	)
	const held = screen.activityUnread
	const moment = pipe(
		Option.all({drawn, index, slot: Option.filter(state.slot, () => !held)}),
		Option.flatMap(found =>
			Option.flatMap(indexOf(found.drawn.board, found.slot), at =>
				Option.fromUndefinedOr(found.drawn.board.rows[found.index]?.slots[at])
			)
		),
		Option.getOrElse(() => ({failures: heading.failures, runs: heading.runs}))
	)
	const chart = Option.match(Option.all({drawn, index}), {
		onNone: () => ({down: [], readouts: [], slots: 0, span: screen.activityRange, ticks: [], up: []}),
		onSome: found =>
			boardChart(found.drawn.board, screen.activityRange, {
				down: found.drawn.bars.rows[found.index]?.down ?? [],
				up: found.drawn.bars.rows[found.index]?.up ?? []
			})
	})
	return chartCell<never>(system, {
		chart: held ? {...chart, readouts: []} : chart,
		detail:
			!held && moment.failures > 0
				? {color: palettes[scheme].error, text: `${compactCountFormat.format(moment.failures)} failed`}
				: undefined,
		height: CHART_HEIGHT,
		held,
		pick: state.pick,
		total: Option.some({unit: runsUnit(moment.runs), value: compactCountFormat.format(moment.runs)})
	})
}

// The list of the chosen operation: its figure over its chart, its runs, the chosen run's spans along time, then the chosen span's failure and logs. The list's own selection marks both the run under the waterfall and the span it shows.
function body(
	screen: ScopeScreen,
	scheme: Scheme,
	ready: Ready,
	chart: Option.Option<ReturnType<typeof chartCell<never>>>
) {
	const apps = pipe(
		screen.apps,
		Array.map(app => app.name),
		Array.sort(Order.String)
	)
	return list<never>(system, {
		key: `operation:${Option.match(screen.operationHeading, {onNone: () => ready.title, onSome: found => found.name})}`,
		rows: [
			...Option.toArray(chart),
			runs(screen, scheme),
			Array.isReadonlyArrayNonEmpty(ready.chart.spans) &&
				section<never>(system, 'waterfall', 'Spans', spanRows(screen, ready.chart, {apps, scheme})),
			...span(screen, scheme, ready)
		],
		selection: {
			id: [...Option.toArray(Option.fromUndefinedOr(screen.activeTrace)), ...Option.toArray(ready.chart.active)],
			select: screen.chosenTrace
		}
	})
}

// The detail beside or over the list: the chosen operation, else the first of the list.
export function detail(h: PhoneHost, screen: ScopeScreen, scheme: Scheme): ColumnOptions<never> {
	const heading = Option.getOrUndefined(screen.operationHeading)
	const found = screen.detail
	if (found.state === 'ready') {
		return {
			content: () =>
				heading === undefined
					? body(screen, scheme, found, Option.none())
					: BoardState(h, {
							key: `detail:${heading.name}`,
							props: {first: screen.activity?.first ?? 0, span: Option.some(screen.activityRange)},
							view: state =>
								body(
									screen,
									scheme,
									found,
									Option.some(
										figure(screen, scheme, heading, {pick: state.pick, slot: Option.fromUndefinedOr(state.slot)})
									)
								)
						}),
			read: screen.detailRead,
			subtitle:
				heading === undefined
					? found.line
					: pipe([heading.app, heading.side], Array.filter(String.isNonEmpty), Array.join(' · ')),
			title: heading?.name ?? found.title,
			toolbar: Array.isReadonlyArrayNonEmpty(screen.detailToolbar)
				? {actions: screen.detailToolbar, choose: screen.toolbar.choose}
				: undefined
		}
	}
	if (found.state === 'empty') {
		if (heading !== undefined) {
			return unavailableColumn({
				cause: 'Choose a longer range to see older runs.',
				symbol: 'list.bullet',
				title: 'No Traces in This Time Frame'
			})
		}
		if (Option.isSome(screen.selection.id)) {
			return unavailableColumn({
				cause: 'Scope has no operation by this name.',
				symbol: 'questionmark.folder',
				title: 'Not Found'
			})
		}
		return unavailableColumn({
			cause: 'Operations appear once an app sends traces.',
			symbol: 'list.bullet',
			title: 'No Operations'
		})
	}
	// While the trace is on its way or failed, the pane draws that state in place of this.
	return {content: Function.constUndefined, read: screen.detailRead, title: heading?.name ?? ''}
}
