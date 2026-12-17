import {Array, Function, Number, Option, Predicate} from 'effect'

import {NOT_FOUND} from '@deslop/components/format'
import type {SymbolName} from '@deslop/components/model'
import {READY} from '@deslop/components/panes'
import {IconButton} from '@deslop/components/web/controls'
import {Empty} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import type {PaneOptions} from '@deslop/components/web/shell'

import type {ScopeScreen} from '#app'

import {appMark} from '#activity/web.ts'
import {runsTable} from '#list/web.ts'
import {appName} from '#telemetry/contract.ts'
import {TRACE_WORDS} from '#traces/screen.ts'
import {spanChart, traceLogs} from '#traces/web.ts'

// A detail with nothing to show: a quiet state, not a failure, as the iPhone draws it.
function unavailable(
	h: WebHost,
	options: {readonly cause?: string; readonly symbol: SymbolName; readonly title: string}
) {
	return {content: () => Empty(h, options), read: READY, title: ''} satisfies PaneOptions<never>
}

// The open operation's runs; a run opens its trace.
function runs(h: WebHost, screen: ScopeScreen, heading: Option.Option.Value<ScopeScreen['operationHeading']>) {
	if (screen.detail.state === 'unavailable' && Array.isReadonlyArrayEmpty(screen.runs)) {
		return {content: Function.constUndefined, read: screen.detailRead, title: heading.name}
	}
	if (Array.isReadonlyArrayEmpty(screen.runs)) {
		return unavailable(h, {symbol: 'list.bullet', title: TRACE_WORDS.noRuns(screen.range)})
	}
	return {
		code: true,
		content: () => runsTable(h, screen),
		lead: appMark(h, heading.app),
		read: READY,
		subtitle: heading.side,
		title: heading.name
	} satisfies PaneOptions<never>
}

// A trace: its root operation, then its service, duration and how it ended, its spans on one clock with a page turn where it has several, then its logs.
function tracePage(h: WebHost, screen: ScopeScreen) {
	const found = screen.detail
	if (found.state !== 'ready') return {content: Function.constUndefined, read: screen.detailRead, title: 'Trace'}
	const root = Option.getOrUndefined(Array.head(found.chart.rows))?.span
	const page = Number.increment(found.page)
	return {
		code: true,
		content: () => [...spanChart(h, screen, found), traceLogs(h, screen, found.logs)],
		controls: found.pages > 1 && [
			screen
				.turnTrace(
					IconButton(h, {disabled: found.page === 0, label: 'Previous page', symbol: 'chevron.left'}),
					'click',
					Number.decrement(found.page)
				)
				.key('previous'),
			screen
				.turnTrace(
					IconButton(h, {disabled: page >= found.pages, label: 'Next page', symbol: 'chevron.right'}),
					'click',
					page
				)
				.key('next')
		],
		lead: Predicate.isUndefined(root) ? undefined : appMark(h, appName(root.service)),
		read: screen.detailRead,
		subtitle: found.pages > 1 ? `${found.heading.subtitle} · page ${page} of ${found.pages}` : found.heading.subtitle,
		title: found.heading.title
	} satisfies PaneOptions<never>
}

// Whether the route opens a detail: a trace, a metric or an operation's runs.
export function detailOpen(screen: ScopeScreen) {
	return (
		Option.isSome(screen.route.search.trace) ||
		Option.isSome(screen.route.search.metric) ||
		Option.isSome(screen.route.search.operation)
	)
}

// The detail beside or over the list: the trace, else the open operation's runs.
export function detail(h: WebHost, screen: ScopeScreen): PaneOptions<never> {
	if (screen.tracePage) return tracePage(h, screen)
	const heading = Option.getOrUndefined(screen.operationHeading)
	if (Predicate.isNotUndefined(heading)) return runs(h, screen, heading)
	if (screen.detail.state !== 'empty') return {content: Function.constUndefined, read: screen.detailRead, title: ''}
	if (detailOpen(screen)) {
		return unavailable(h, {
			cause: 'Choose another operation from the app timeline.',
			symbol: 'doc.text',
			title: NOT_FOUND
		})
	}
	return {content: Function.constUndefined, read: READY, title: ''}
}
