import {Array, Duration, Number, Function, Option, Predicate, Struct, pipe} from 'effect'

import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState, boardAxis} from '@deslop/components/native/mirror'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {
	chartCell,
	fact,
	linkRow,
	list,
	meter,
	opensMark,
	row,
	rowAction,
	section,
	stateMark
} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {listMessage, loadingSection, unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {READY} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'

import type {ScopeScreen} from '#app'

import {boardOfActivity} from '#activity/screen.ts'
import {appTitle} from '#activity/shared.ts'
import {operationLine} from '#directory/screen.ts'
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

// The operation's slowest runs, a failed one naming its failing span under its age, each with its duration and a full row bar against the slowest; the list's own selection marks the one under the waterfall.
function runs(screen: ScopeScreen, theme: Theme) {
	if (!Array.isReadonlyArrayNonEmpty(screen.runs)) return false
	const palette = iphonePalettes[theme.scheme]
	const longest = Array.reduce(screen.runs, 1, (time, item) => Number.max(time, Duration.toMillis(item.duration)))
	return section<never>(
		system,
		'runs',
		'Slowest runs',
		Array.map(screen.runs, item => {
			const duration = Option.getOrElse(item.trailing, Function.constant(''))
			return row<never>(system, theme, {
				figures: meter<never>(system, theme.scheme, Duration.toMillis(item.duration) / longest, {
					label: duration,
					tone: Option.isSome(item.problem) ? 'error' : 'healthy'
				}).prop('modifiers', [
					Modifier.cases.frame.make({maxWidth: Option.some(Infinity)}),
					Modifier.cases.accessibilityHidden.make({hidden: true})
				]),
				id: item.id,
				label: Array.join([item.title, Option.isSome(item.problem) ? item.line : 'Passed'], ', '),
				name: item.title,
				subtitle: item.line,
				// Only the line that names the failing span takes the error colour.
				subtitleColor: Option.isSome(item.problem) ? palette.error : undefined,
				value: duration
			})
		})
	)
}

// The picked span under its name, right below the waterfall, so picking one moves nothing above it: its own failure where it has one, then its attributes. A tap on an attribute or log leaves the run and span selected.
function span(screen: ScopeScreen, theme: Theme, ready: Ready) {
	const palette = iphonePalettes[theme.scheme]
	return [
		...Option.toArray(
			pipe(
				ready.span,
				Option.filter(found => Array.isReadonlyArrayNonEmpty(found.fields) || Option.isSome(ready.spanFailure)),
				Option.map(found =>
					section<never>(system, 'span', found.title, [
						...Option.toArray(
							Option.map(ready.spanFailure, failure =>
								fact<never>(system, theme, {
									color: palette.error,
									id: 'span-failure',
									mark: stateMark<never>(system, theme.scheme, 'error', 'Failed'),
									name: `${failure.text} ${failure.code}`,
									wrap: true
								})
							)
						),
						...Array.map(found.fields, field =>
							Option.match(Option.fromUndefinedOr(field.url), {
								onNone: () =>
									fact<never>(system, theme, {
										id: field.id,
										mark: LogoTile<never>(system, {scheme: theme.scheme, symbol: 'tag'}),
										name: field.label,
										value: field.value
									}),
								// A page's address: the whole row opens it outside the app, the address on one line under its name.
								onSome: url =>
									linkRow<never>(
										system,
										theme,
										{
											id: field.id,
											label: `${field.label}, ${field.value}`,
											mark: LogoTile<never>(system, {scheme: theme.scheme, symbol: 'link'}),
											name: field.label,
											opens: 'outside',
											subtitle: field.value
										},
										el => screen.openLink(el, 'buttonPress', url)
									)
							})
						)
					])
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
		...logs(screen, theme, 'span', 'Logs', ready.spanLogs)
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
		Predicate.isNotUndefined(screen.detailNotice) && retryRow(theme, screen.detailNotice, screen.retry)
	]
	const rows = [
		Option.match(ready, {
			onNone: () => loadingSection<never>(system, 'waterfall'),
			onSome: found =>
				Array.isReadonlyArrayNonEmpty(found.chart.spans) &&
				section<never>(system, 'waterfall', 'Spans', spanRows(screen, found.chart, {scheme: theme.scheme}))
		}),
		...Option.match(ready, {onNone: Array.empty, onSome: found => span(screen, theme, found)}),
		runs(screen, theme),
		...Option.match(ready, {
			onNone: Array.empty,
			onSome: found => logs(screen, theme, 'trace', 'Trace logs', found.logs)
		})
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
	// The waterfall and logs stay put during chart inspection.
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
			const cell = chartCell<never>(system, theme, {
				chart: held ? {...chart, readouts: []} : chart,

				held,
				pick: state.pick,
				total: Option.none()
			})
			return list<never>(system, {...options, rows: [...notices, cell, ...rows]})
		}
	})
}

// What an empty detail says: no runs in the range for a known operation, an unknown chosen name, else nothing.
function emptyDetail(screen: ScopeScreen) {
	if (Option.isSome(screen.operationHeading)) {
		return unavailableColumn({symbol: 'list.bullet', title: 'No Runs Today'})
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

// An app's operations over the day, the failing first with their failed share; selecting one opens its runs.
function appOperations(screen: ScopeScreen, theme: Theme) {
	return list<never>(system, {
		key: 'operations',
		meterRows: true,
		rows: [
			Predicate.isNotUndefined(screen.overviewNotice) && retryRow(theme, screen.overviewNotice, screen.retry),
			Array.isReadonlyArrayEmpty(screen.operations)
				? listMessage<never>(system, {symbol: 'list.bullet', title: 'No Runs Today'})
				: section<never>(
						system,
						'operations',
						'',
						Array.map(screen.operations, operation =>
							row<never>(system, theme, {
								action: opensMark<never>(system, 'inside'),
								figures:
									operation.failed &&
									meter<never>(system, theme.scheme, operation.failureShare, {label: operation.label, tone: 'error'}),
								id: operation.id,
								label: operation.label,
								name: operation.title
							})
						)
					)
		],
		selection: {id: Option.fromUndefinedOr(screen.defaultId), select: screen.chosen}
	})
}

// The detail beside or over the list: an app's operations, the chosen operation, or beside the home the incident it shows.
export function detail(h: PhoneHost, screen: ScopeScreen, theme: Theme): ColumnOptions<never> {
	if (Predicate.isNotUndefined(screen.appPage)) {
		return {content: () => appOperations(screen, theme), read: screen.listRead, title: appTitle(screen.appPage)}
	}
	const heading = Option.getOrUndefined(screen.operationHeading)
	const found = screen.detail
	if (found.state === 'ready') {
		return {
			content: () => body(h, screen, theme, Option.some(found)),
			read: screen.detailRead,
			subtitle: Predicate.isUndefined(heading) ? found.line : operationLine(heading),
			title: heading?.name ?? found.title
		}
	}
	if (found.state === 'empty') return emptyDetail(screen)
	// A failed read draws its own state. While the trace is on its way the operation stays drawn when it is known, else the pane holds placeholder rows.
	return {
		content: Function.constUndefined,
		read: screen.detailRead,
		subtitle: Predicate.isUndefined(heading) ? undefined : operationLine(heading),
		title: heading?.name ?? '',
		waiting: Predicate.isUndefined(heading) ? undefined : () => body(h, screen, theme, Option.none())
	}
}
