import {Array, Function, Option, Order, String, pipe} from 'effect'

import {countFormat} from '@deslop/components/format'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {heroMetrics} from '@deslop/components/native/hero'
import {BoardState} from '@deslop/components/native/mirror'
import {Modifier} from '@deslop/components/native/modifiers'
import {chartCell, list, row, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {neutralTint, system} from '@deslop/components/native/swift-ui'
import {READY} from '@deslop/components/panes'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {ScopeScreen} from '#app'

import {boardChart} from '#activity/iphone.ts'
import {boardOfActivity} from '#activity/screen.ts'
import type {Row} from '#activity/screen.ts'
import type {LogScope, logRows} from '#telemetry/screen.ts'
import {spanRows} from '#traces/iphone.ts'

type Ready = Extract<ScopeScreen['detail'], {state: 'ready'}>

const SECONDARY = Modifier.cases.foregroundStyle.make({style: {hierarchical: 'secondary'}})

function unavailableColumn(options: Parameters<typeof unavailable<never>>[1]) {
	return {content: () => unavailable<never>(system, options), read: READY, title: ''} satisfies ColumnOptions<never>
}

// A page of log entries, newest first, with its pager beneath.
function logs(screen: ScopeScreen, scheme: Scheme, scope: LogScope, title: string, page: ReturnType<typeof logRows>) {
	if (!Array.isReadonlyArrayNonEmpty(page.entries)) return []
	const palette = palettes[scheme]
	return [
		section<never>(system, `logs:${scope}`, title, [
			...Array.map(page.entries, log =>
				system
					.Column<never>()
					.key(log.id)
					.prop('alignment', 'leading')
					.prop('spacing', 2)
					.prop('modifiers', [
						Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(10_000)})
					])
					.children(
						system
							.Text<never>()
							.prop('text', log.time)
							.prop('modifiers', [
								Modifier.cases.font.make({textStyle: Option.some('caption')}),
								Modifier.cases.monospacedDigit.make({}),
								SECONDARY
							]),
						system
							.Text<never>()
							.prop('text', log.text)
							.prop('modifiers', [
								Modifier.cases.font.make({textStyle: Option.some('footnote')}),
								...(log.failed ? [Modifier.cases.foregroundStyle.make({style: palette.error})] : [])
							])
					)
			),
			page.previous &&
				screen.logPage(
					system.Button<never>().key('previous').prop('label', 'Previous logs'),
					'buttonPress',
					scope,
					'previous'
				),
			page.next &&
				screen.logPage(system.Button<never>().key('next').prop('label', 'Next logs'), 'buttonPress', scope, 'next')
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

// The chosen span's failure and attributes under its name, and its logs.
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
						row<never>(system, {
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

// The list of the chosen operation: its runs over the chosen run's spans along time, then the chosen span.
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
			heroMetrics<never>(system, 'kpis', [
				// Every run of the range, not only the kept ones listed below.
				...Option.match(screen.operationHeading, {
					onNone: Array.empty,
					onSome: found => [
						{label: 'RUNS', value: countFormat.format(found.runs)},
						{
							color: found.failures > 0 ? palettes[scheme].error : undefined,
							label: 'FAILED',
							value: countFormat.format(found.failures)
						}
					]
				}),
				{label: 'SPANS', value: countFormat.format(ready.chart.spans.length)}
			]),
			...Option.toArray(chart),
			runs(screen, scheme),
			Array.isReadonlyArrayNonEmpty(ready.chart.spans) &&
				section<never>(system, 'waterfall', ready.line, spanRows(screen, ready.chart, {apps, scheme})),
			...span(screen, scheme, ready)
		],
		// The list's own selection: the run under the waterfall, as the system draws a selected row.
		selection: {id: Option.fromUndefinedOr(screen.activeTrace), select: screen.chosenTrace}
	})
}

// The detail beside or over the list: the chosen operation, else the first of the list.
export function detail(h: PhoneHost, screen: ScopeScreen, scheme: Scheme): ColumnOptions<never> {
	const heading = Option.getOrUndefined(screen.operationHeading)
	const found = screen.detail
	if (found.state === 'ready') {
		return {
			// The operation's own chart is the home's, cut to it, over its list.
			content: () =>
				Option.match(
					Option.all({activity: Option.fromUndefinedOr(screen.activity), heading: screen.operationHeading}),
					{
						onNone: () => body(screen, scheme, found, Option.none()),
						onSome: own => {
							const drawn = boardOfActivity(own.activity, scheme)
							return pipe(
								drawn.board.rows,
								Array.findFirstIndex(
									(candidate: Row) =>
										candidate.app === own.heading.key.app &&
										candidate.name === own.heading.key.name &&
										candidate.runtime === own.heading.key.runtime
								),
								Option.match({
									onNone: () => body(screen, scheme, found, Option.none()),
									onSome: index =>
										BoardState(h, {
											key: `detail:${own.heading.name}`,
											props: {first: drawn.board.first, span: Option.some(screen.activityRange)},
											view: state =>
												body(
													screen,
													scheme,
													found,
													Option.some(
														chartCell<never>(system, {
															chart: boardChart(drawn.board, screen.activityRange, {
																down: drawn.bars.rows[index]?.down ?? [],
																up: drawn.bars.rows[index]?.up ?? []
															}),
															height: 110,
															pick: state.pick,
															total: Option.none()
														})
													)
												)
										})
								})
							)
						}
					}
				),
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
