import {Array, Function, Option, Predicate, Struct, pipe} from 'effect'

import {figureText} from '@deslop/components/format'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState, boardAxis} from '@deslop/components/native/mirror'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {chartCell, fact, list, row, rowAction, section, stateMark} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {loadingSection, unavailable} from '@deslop/components/native/states'
import {neutralTint, system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {READY} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'

import type {ScopeScreen} from '#app'

import {boardOfActivity, indexOf} from '#activity/screen.ts'
import {operationFigures, operationLine} from '#directory/screen.ts'
import {logRow, retryRow} from '#list/iphone.ts'
import type {LogScope, logRows} from '#telemetry/screen.ts'
import {spanRows} from '#traces/iphone.ts'

type Ready = Extract<ScopeScreen['detail'], {state: 'ready'}>

function unavailableColumn(options: Parameters<typeof unavailable<never>>[1]) {
	return {content: () => unavailable<never>(system, options), read: READY, title: ''} satisfies ColumnOptions<never>
}

// The entries read so far, oldest first, in the one log row; the last row holds the place of the next page and reads it once it comes on screen, or says the page failed, with Retry.
function logs(screen: ScopeScreen, theme: Theme, scope: LogScope, title: string, page: ReturnType<typeof logRows>) {
	if (!Array.isReadonlyArrayNonEmpty(page.entries) && !page.failed) return []
	return [
		section<never>(system, `logs:${scope}`, title, [
			...Array.map(page.entries, log =>
				fact<never>(
					system,
					theme,
					logRow(theme.scheme, {id: log.id, level: log.level, message: log.text, time: log.time})
				)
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
				row<never>(system, theme, {
					action: rowAction<never>(system, {disabled: false, label: 'Retry'}, el => screen.retry(el, 'buttonPress')),
					color: iphonePalettes[theme.scheme].error,
					id: `failed:${page.pages}`,
					mark: stateMark<never>(system, theme.scheme, 'error', 'Failed'),
					name: 'Couldn’t load logs'
				})
		])
	]
}

// The operation's slowest runs, a failed one naming its failing span under its age; the list's own selection marks the one under the waterfall.
function runs(screen: ScopeScreen, theme: Theme) {
	if (!Array.isReadonlyArrayNonEmpty(screen.runs)) return false
	const palette = iphonePalettes[theme.scheme]
	return section<never>(
		system,
		'runs',
		'Slowest runs',
		Array.map(screen.runs, item =>
			row<never>(system, theme, {
				id: item.id,
				mark: Option.isSome(item.problem)
					? stateMark<never>(system, theme.scheme, 'error', 'Failed')
					: stateMark<never>(system, theme.scheme, 'healthy', 'Passed'),
				name: item.title,
				subtitle: item.line,
				// Only the line that names the failing span takes the error colour.
				subtitleColor: Option.isSome(item.problem) ? palette.error : undefined,
				value: Option.getOrUndefined(item.trailing)
			})
		)
	)
}

// A tap on an attribute or log leaves the run and span selected.
function span(screen: ScopeScreen, theme: Theme, ready: Ready) {
	return [
		...Option.toArray(
			pipe(
				ready.span,
				Option.filter(found => Array.isReadonlyArrayNonEmpty(found.fields)),
				Option.map(found =>
					section<never>(
						system,
						'span',
						found.title,
						Array.map(found.fields, field =>
							fact<never>(system, theme, {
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
								mark: LogoTile<never>(system, {
									scheme: theme.scheme,
									symbol: Predicate.isUndefined(field.url) ? 'tag' : 'link'
								}),
								name: field.label,
								value: Predicate.isUndefined(field.url) ? field.value : undefined
							})
						)
					)
				)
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
		...logs(screen, theme, 'span', 'Logs', ready.spanLogs),
		...logs(screen, theme, 'trace', 'Trace logs', ready.logs)
	]
}

// Keep the diagnostic ahead of the chart and the list of runs. Until the chosen run's trace is read, its chart and runs stay drawn from the operation, and only its spans wait.
function body(h: PhoneHost, screen: ScopeScreen, theme: Theme, ready: Option.Option<Ready>) {
	const heading = Option.getOrUndefined(screen.operationHeading)
	const title = heading?.name ?? Option.match(ready, {onNone: Function.constant(''), onSome: found => found.title})
	const notices = [
		// Why the trace failed, as the web's failure line says it.
		...Option.toArray(
			pipe(
				ready,
				Option.flatMap(Struct.get('failure')),
				Option.map(found =>
					section<never>(system, 'trace-failure', '', [
						fact<never>(system, theme, {
							color: iphonePalettes[theme.scheme].error,
							id: 'trace-failure',
							mark: stateMark<never>(system, theme.scheme, 'error', 'Failed'),
							name: `${found.text} ${found.code}`,
							wrap: true
						})
					])
				)
			)
		),
		screen.copyFailed && retryRow(theme, 'Couldn’t copy trace link', screen.copyTrace),
		Predicate.isNotUndefined(screen.detailNotice) && retryRow(theme, screen.detailNotice, screen.retry),
		// The picked span's own failure, headed by its name, where the trace's failure line does not already say it.
		...Option.toArray(
			Option.flatMap(ready, found =>
				Option.map(Option.all({failure: found.spanFailure, span: found.span}), picked =>
					section<never>(system, 'failure', picked.span.title === title ? '' : picked.span.title, [
						fact<never>(system, theme, {
							color: iphonePalettes[theme.scheme].error,
							id: 'span-failure',
							mark: stateMark<never>(system, theme.scheme, 'error', 'Failed'),
							name: `${picked.failure.text} ${picked.failure.code}`,
							wrap: true
						})
					])
				)
			)
		)
	]
	const rows = [
		Option.match(ready, {
			onNone: () => loadingSection<never>(system, 'waterfall'),
			onSome: found =>
				Array.isReadonlyArrayNonEmpty(found.chart.spans) &&
				section<never>(system, 'waterfall', 'Spans', spanRows(screen, found.chart, {scheme: theme.scheme}))
		}),
		runs(screen, theme),
		...Option.match(ready, {onNone: Array.empty, onSome: found => span(screen, theme, found)})
	] as const
	const options = {
		key: `operation:${title}`,
		selection: {
			id: [
				...Option.toArray(Option.fromUndefinedOr(screen.activeTrace)),
				...Option.toArray(Option.flatMap(ready, found => found.chart.active))
			],
			select: screen.chosenTrace
		}
	}
	if (Predicate.isUndefined(heading)) return list<never>(system, {...options, rows: [...notices, ...rows]})
	// Only the figure follows a scrub. The waterfall, logs and chart geometry stay put.
	const drawn = Option.map(Option.fromUndefinedOr(screen.activity), activity => boardOfActivity(activity, theme.scheme))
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
	// Each slot's runs as one bar, the failed ones at its foot in red, as the web draws them.
	const chart = Option.match(Option.all({drawn, index}), {
		onNone: () => ({down: [], readouts: [], slots: 0, span: screen.activityRange, ticks: [], up: []}),
		onSome: found => ({
			...boardAxis(found.drawn.board, screen.activityRange),
			down: [],
			up: found.drawn.bars.rows[found.index]?.stacked ?? []
		})
	})

	return BoardState(h, {
		key: `detail:${heading.name}`,
		props: {first: screen.activity?.first ?? 0, span: screen.activityRange},
		view: state => {
			const moment = pipe(
				Option.all({drawn, index, slot: Option.filter(state.slot, () => !held)}),
				Option.flatMap(found =>
					Option.flatMap(indexOf(found.drawn.board, found.slot), at =>
						Option.fromUndefinedOr(found.drawn.board.rows[found.index]?.slots[at])
					)
				),
				Option.getOrElse(() => ({failures: heading.failures, runs: heading.runs}))
			)
			// The web's figures: runs, failed runs with their share, and the range's p95.
			const said = operationFigures(moment, heading.p95)
			const cell = chartCell<never>(system, theme, {
				chart: held ? {...chart, readouts: []} : chart,
				figures: [
					{
						color: said.failing ? iphonePalettes[theme.scheme].error : undefined,
						label: 'Failed',
						value: said.failing ? `${said.failed} · ${said.shareText}` : said.failed
					},
					{label: 'p95', value: figureText(said.p95)}
				],
				held,
				pick: state.pick,
				total: Option.some({unit: 'Runs', value: said.runs})
			})
			return list<never>(system, {...options, rows: [...notices, cell, ...rows]})
		}
	})
}

// What an empty detail says: no runs in the range for a known operation, an unknown chosen name, else nothing.
function emptyDetail(screen: ScopeScreen) {
	if (Option.isSome(screen.operationHeading)) {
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
	return {content: Function.constUndefined, read: READY, title: ''}
}

// The detail beside or over the list: the chosen operation, else the first of the list.
export function detail(h: PhoneHost, screen: ScopeScreen, theme: Theme): ColumnOptions<never> {
	const heading = Option.getOrUndefined(screen.operationHeading)
	// Whether the operation is failing, as the web's header says beside its name.
	const state = Predicate.isUndefined(heading) ? undefined : operationFigures(heading, heading.p95).state
	const accessory = Predicate.isUndefined(state)
		? undefined
		: system
				.Stack<never>()
				.key('operation-state')
				.prop('spacing', 4)
				.children(
					stateMark<never>(system, theme.scheme, state.tone, state.label),
					system
						.Text<never>()
						.prop('text', state.label)
						.prop('modifiers', [
							Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
							Modifier.cases.foregroundStyle.make({style: iphonePalettes[theme.scheme][state.tone]})
						])
				)
	const found = screen.detail
	if (found.state === 'ready') {
		return {
			accessory,
			content: () => body(h, screen, theme, Option.some(found)),
			read: screen.detailRead,
			subtitle: Predicate.isUndefined(heading) ? found.line : operationLine(heading),
			title: heading?.name ?? found.title,
			toolbar: Array.isReadonlyArrayNonEmpty(screen.detailToolbar)
				? {actions: screen.detailToolbar, choose: screen.toolbar.choose}
				: undefined
		}
	}
	if (found.state === 'empty') return emptyDetail(screen)
	// A failed read draws its own state. While the trace is on its way the operation stays drawn when it is known, else the pane holds placeholder rows.
	return {
		accessory,
		content: Function.constUndefined,
		read: screen.detailRead,
		subtitle: Predicate.isUndefined(heading) ? undefined : operationLine(heading),
		title: heading?.name ?? '',
		waiting: Predicate.isUndefined(heading) ? undefined : () => body(h, screen, theme, Option.none())
	}
}
