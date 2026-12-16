import {Array, Function, Number, Option, Predicate} from 'effect'

import {rangeLabel} from '@deslop/components/format'
import {PaneRead, READY} from '@deslop/components/panes'
import {colors} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import {ROW_OPEN, type RowLink} from '@deslop/components/web/menu'
import {historyAxis, historyPlot} from '@deslop/components/web/mirror'
import type {WebHost} from '@deslop/components/web/page'
import {Row, quantity, stateMark} from '@deslop/components/web/row'
import {figureSection, list, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'

import type {ScopeScreen} from '#app'

import {SLOTS} from '#activity/contract.ts'
import {STATE_INFO, appTitle, durationPoints, type HistoryRow} from '#activity/shared.ts'
import {appTile} from '#activity/web.ts'
import {logs, spanChart} from '#traces/web.ts'

// A detail with nothing to show: one centred line.
function unavailable(line: string) {
	return {
		content: Function.constUndefined,
		read: PaneRead.Failed({message: line, retry: false}),
		title: ''
	} satisfies ColumnOptions<never>
}

// A trace opens its own page. Its status, name and timing stay in the list.
function runs(h: WebHost, screen: ScopeScreen, heading: Option.Option.Value<ScopeScreen['operationHeading']>) {
	if (screen.detail.state === 'unavailable' && Array.isReadonlyArrayEmpty(screen.runs)) {
		return {content: Function.constUndefined, read: screen.detailRead, title: heading.name}
	}
	if (Array.isReadonlyArrayEmpty(screen.runs)) return unavailable(`No runs in the last ${rangeLabel(screen.range)}`)
	const longest = Array.reduce(screen.runs, 1, (most, item) => Number.max(most, item.ms))
	return {
		code: true,
		content: () =>
			list(h, {
				key: 'runs',
				rows: [
					section(
						h,
						'traces',
						'Traces',
						Array.map(screen.runs, item =>
							Row.Root(h, {key: item.id}).children(
								Row.Content(h, {
									label: item.label,
									target: {
										href: screen.links.run(item.id),
										open: link => screen.selection.select(link, ROW_OPEN, item.id)
									}
								})
									.class('scope-run')
									.children(
										stateMark(h, item.state.tone),
										Row.Title(h, {text: item.title}),
										h.span.class('scope-run-age').children(item.age),
										quantity(h, item.ms / longest, item.figure, {tone: item.state.tone, width: 64})
									)
							)
						)
					)
				]
			}),
		lead: appTile(h, heading.app),
		read: READY,
		title: heading.name
	} satisfies ColumnOptions<never>
}

function timeline(h: WebHost, screen: ScopeScreen) {
	const rows: readonly HistoryRow[] = screen.history?.rows ?? []
	return list(h, {
		key: 'history',
		rows: [
			!screen.hour.live && screen.live(Row.Action(h).attr('data-live', ''), 'click').children('Live'),
			...Array.map(rows, row => {
				const state = STATE_INFO[row.state]
				const target = Predicate.hasProperty(row, 'key')
					? {
							href: screen.links.operation(row.key),
							open: (link: ReturnType<typeof RowLink<never>>) => screen.openOperation(link, ROW_OPEN, row.key)
						}
					: {
							href: screen.links.app(row.app),
							open: (link: ReturnType<typeof RowLink<never>>) => screen.openApp(link, ROW_OPEN, row.app)
						}
				return Row.Root(h, {key: row.id})
					.class('scope-history')
					.children(
						Row.Content(h, {label: row.label, target})
							.class('scope-history-link')
							.attr('title', row.label)
							.children(
								h.span
									.class('scope-history-name')
									.children(Icon(h, state.symbol, 14, Option.some(colors[state.tone])), h.span.children(row.name)),
								historyPlot(
									h,
									durationPoints(row, {progress: colors.progress, warning: 'var(--scope-excess)'}),
									SLOTS,
									screen.history?.midpoint ?? ''
								)
							)
					)
			}),
			Array.isReadonlyArrayEmpty(rows)
				? h.p.class('scope-empty').children('No runs this hour')
				: historyAxis(h, screen.history?.axis ?? [])
		]
	}).class('scope-timeline')
}

function overview(h: WebHost, screen: ScopeScreen) {
	return {
		content: () => timeline(h, screen),
		lead: Predicate.isUndefined(screen.appPage) ? Icon(h, 'waveform.path.ecg', 14) : appTile(h, screen.appPage),
		read: screen.hour.read,
		title: screen.hour.title ?? (Predicate.isUndefined(screen.appPage) ? 'All apps' : appTitle(screen.appPage))
	} satisfies ColumnOptions<never>
}

function tracePage(h: WebHost, screen: ScopeScreen) {
	const found = screen.detail
	const heading = Option.getOrUndefined(screen.operationHeading)
	const app = heading?.app ?? (found.state === 'ready' ? Option.getOrUndefined(found.app) : undefined)
	return {
		code: true,
		content: () =>
			found.state === 'ready' &&
			list(h, {
				key: found.traceId,
				rows: [
					figureSection(h, 'waterfall', '', spanChart(h, screen, found.traceId, found.chart)),
					...logs(h, screen, found.logs)
				]
			}),
		controls: [found.state === 'ready' && h.span.class('scope-when').children(Icon(h, 'clock', 14), found.age)],
		lead: Predicate.isUndefined(app) ? undefined : appTile(h, app),
		read: screen.detailRead,
		title: heading?.name ?? (found.state === 'ready' ? found.title : 'Trace')
	} satisfies ColumnOptions<never>
}

export function detail(h: WebHost, screen: ScopeScreen): ColumnOptions<never> {
	if (screen.overviewActive || Predicate.isNotUndefined(screen.appPage)) return overview(h, screen)
	if (screen.tracePage) return tracePage(h, screen)
	const heading = Option.getOrUndefined(screen.operationHeading)
	if (Predicate.isNotUndefined(heading)) return runs(h, screen, heading)
	if (screen.detail.state !== 'empty') return {content: Function.constUndefined, read: screen.detailRead, title: ''}
	if (Option.isSome(screen.selection.id)) {
		return unavailable('Operation unavailable. Choose another operation from the app timeline.')
	}
	return {content: Function.constUndefined, read: READY, title: ''}
}
