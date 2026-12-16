import {Array, Duration, Number, Function, Option, Predicate} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {historyAxis, historyPlot} from '@deslop/components/native/mirror'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {fact, linkRow, list, meter, section, stateMark} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {listMessage, unavailable} from '@deslop/components/native/states'
import {NO_SEPARATOR, system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {READY} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'

import type {ScopeScreen} from '#app'

import {SLOTS} from '#activity/contract.ts'
import {appTitle, durationPoints, STATE_INFO, type HistoryRow} from '#activity/shared.ts'
import {operationLine} from '#directory/screen.ts'
import {logRow} from '#list/iphone.ts'
import {DiagnosticRead, SpanLocator, type TraceSpan} from '#telemetry/contract.ts'
import {logRows, spanDetail, spanFailureText} from '#telemetry/screen.ts'
import {spanRows} from '#traces/iphone.ts'
import {milliseconds, type Disclosures} from '#traces/screen.ts'

const LABEL_WIDTH = 120

type Ready = Extract<ScopeScreen['detail'], {state: 'ready'}>

function unavailableColumn(options: Parameters<typeof unavailable<never>>[1]) {
	return {content: () => unavailable<never>(system, options), read: READY, title: ''} satisfies ColumnOptions<never>
}

// The entries read so far, oldest first, in the one log row; the last row holds the place of the next page and reads it once it comes on screen, and keeps earlier entries while reconnecting.
function logs(screen: ScopeScreen, theme: Theme, page: ReturnType<typeof logRows>, options: {span?: string} = {}) {
	if (!Array.isReadonlyArrayNonEmpty(page.entries) && Predicate.isUndefined(page.problem)) return []
	const key = options.span ?? 'trace'
	const more = system
		.Column<never>()
		.key(`more:${key}:${page.pages}`)
		.prop('modifiers', [
			Modifier.cases.frame.make({maxWidth: Option.some(Infinity)}),
			Modifier.cases.onAppear.make({}),
			Modifier.cases.accessibilityLabel.make({label: 'Loading more logs'})
		])
		.children(system.Progress<never>())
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
		return unavailableColumn({symbol: 'list.bullet', title: 'No Runs in This Time Frame'})
	}
	if (Option.isSome(screen.selection.id)) {
		return unavailableColumn({
			cause: 'Choose another operation from the app timeline.',
			symbol: 'questionmark.folder',
			title: 'Not Found'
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
	return {
		content: () =>
			list<never>(system, {
				key: 'runs',
				rows: [
					section<never>(
						system,
						'runs',
						'Traces',
						Array.map(screen.runs, item =>
							linkRow<never>(
								system,
								theme,
								{
									figures: meter<never>(system, theme.scheme, item.ms / longest, {
										label: item.duration,
										tone: item.state.tone
									}).prop('modifiers', [
										Modifier.cases.frame.make({maxWidth: Option.some(Infinity)}),
										Modifier.cases.accessibilityHidden.make({hidden: true})
									]),
									id: item.id,
									label: item.label,
									mark: stateMark<never>(system, theme.scheme, item.state.tone, item.state.label),
									name: item.title,
									opens: 'inside',
									subtitle: item.age,
									value: item.duration
								},
								el => screen.selection.select(el, 'buttonPress', item.id)
							)
						)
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
		system
			.Column<never>()
			.key(`timing:${key}`)
			.prop('alignment', 'leading')
			.prop('spacing', 6)
			.prop('modifiers', [NO_SEPARATOR])
			.children(
				Predicate.isNotUndefined(cause) &&
					system
						.Text<never>()
						.prop('text', Array.join(Array.getSomes([cause.error, cause.detail]), ' · '))
						.prop('modifiers', [
							Modifier.cases.font.make({textStyle: Option.some('footnote')}),
							Modifier.cases.foregroundStyle.make({style: iphonePalettes[theme.scheme].error})
						]),
				system
					.Text<never>()
					.prop('text', `Start   +${milliseconds(Duration.toMillis(span.offsetMs))}`)
					.prop('modifiers', [
						Modifier.cases.font.make({textStyle: Option.some('caption')}),
						Modifier.cases.monospacedDigit.make({}),
						SECONDARY
					])
			),
		AsyncResult.isInitial(page.result) && system.Progress<never>().key(`loading:${key}`),
		missing &&
			system
				.Text<never>()
				.key(`missing:${key}`)
				.prop('text', 'This span is no longer available')
				.prop('modifiers', [SECONDARY]),
		...Array.map(fields, field => {
			const id = `${key}:${field.id}`
			const url = field.url
			if (Predicate.isUndefined(url)) {
				return fact<never>(system, theme, {
					id,
					mark: LogoTile<never>(system, {scheme: theme.scheme, symbol: 'tag'}),
					name: field.label,
					subtitle: field.full,
					wrap: true
				})
			}
			return linkRow<never>(
				system,
				theme,
				{
					id,
					label: `${field.label}, ${field.value}`,
					mark: LogoTile<never>(system, {scheme: theme.scheme, symbol: 'link'}),
					name: field.label,
					opens: 'outside',
					subtitle: field.value,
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
				? listMessage<never>(system, {symbol: 'list.bullet', title: 'No Spans Recorded'})
				: section<never>(
						system,
						'waterfall',
						'',
						spanRows(screen, ready, theme.scheme, (span, page) => spanDetails(screen, theme, span, page))
					),
			Array.isReadonlyArrayNonEmpty(entries) && section<never>(system, 'trace-logs', 'Trace logs', entries)
		]
	})
}

function historyRow(item: HistoryRow, theme: Theme, midpoint: string) {
	const palette = iphonePalettes[theme.scheme]
	const state = STATE_INFO[item.state]
	const name = system
		.Stack<never>()
		.prop('spacing', 6)
		.prop('modifiers', [
			Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
			...(theme.large
				? []
				: [Modifier.cases.frame.make({alignment: Option.some('leading'), width: Option.some(LABEL_WIDTH)})])
		])
		.children(
			system
				.Image<never>()
				.prop('systemName', state.nativeSymbol)
				.prop('modifiers', [Modifier.cases.foregroundStyle.make({style: palette[state.tone]})]),
			system.Text<never>().prop('text', item.name)
		)
	const bars = historyPlot(durationPoints(item, palette), SLOTS, midpoint)
	const modifiers = [
		NO_SEPARATOR,
		Modifier.cases.rowAnchor.make({key: item.id}),
		Modifier.cases.tag.make({tag: item.id}),
		Modifier.cases.contentShape.make({shape: 'rectangle'}),
		Modifier.cases.accessibilityElement.make({children: 'ignore'}),
		Modifier.cases.accessibilityLabel.make({label: item.label})
	]
	return theme.large
		? system.Column<never>().key(item.id).prop('alignment', 'leading').prop('modifiers', modifiers).children(name, bars)
		: system.Stack<never>().key(item.id).prop('spacing', 0).prop('modifiers', modifiers).children(name, bars)
}

function timeline(screen: ScopeScreen, theme: Theme) {
	const rows: readonly HistoryRow[] = screen.history?.rows ?? []
	const midpoint = screen.history?.midpoint ?? ''
	const leading = theme.large ? 0 : LABEL_WIDTH
	return list<never>(system, {
		key: 'history',
		rows: [
			!screen.hour.live && screen.live(system.Button<never>().prop('label', 'Live'), 'buttonPress'),
			Array.isReadonlyArrayEmpty(rows)
				? listMessage<never>(system, {symbol: 'list.bullet', title: 'No Runs This Hour'})
				: section<never>(system, 'history', '', [
						...Array.map(rows, item => historyRow(item, theme, midpoint)),
						historyAxis(screen.history?.axis ?? [], leading, midpoint)
					])
		],
		selection: {id: Option.none(), select: screen.chosen}
	})
}

export function detail(screen: ScopeScreen, theme: Theme): ColumnOptions<never> {
	if (screen.overviewActive || Predicate.isNotUndefined(screen.appPage)) {
		return {
			content: () => timeline(screen, theme),
			place: screen.appPage ?? 'overview',
			read: screen.hour.read,
			subtitle: screen.hour.title,
			title: Predicate.isUndefined(screen.appPage) ? 'All apps' : appTitle(screen.appPage)
		}
	}
	const heading = Option.getOrUndefined(screen.operationHeading)
	const found = screen.detail
	const accessory =
		screen.tracePage &&
		Option.isSome(screen.route.search.operation) &&
		screen.selection.back(
			system.Button<never>().prop('label', 'Traces').prop('systemImage', 'list.bullet'),
			'buttonPress'
		)
	if (found.state === 'ready') {
		return {
			accessory,
			content: () => waterfall(screen, theme, found),
			place: `${found.traceId}:${found.page}`,
			read: screen.detailRead,
			subtitle: found.count,
			title: 'Trace'
		}
	}
	if (!screen.tracePage && Predicate.isNotUndefined(heading)) return runs(screen, theme, heading)
	if (found.state === 'empty') return emptyDetail(screen)
	return {
		accessory,
		content: Function.constUndefined,
		place: Option.getOrUndefined(screen.route.search.trace),
		read: screen.detailRead,
		title: screen.tracePage ? 'Trace' : (heading?.name ?? '')
	}
}
