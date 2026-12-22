import {Array, Duration, Function, Number, Option, Predicate} from 'effect'

import {ticksOf} from '@deslop/components/board'
import {PAGE_TURNS} from '@deslop/components/components'
import {NOT_FOUND, durationOf} from '@deslop/components/format'
import {READY} from '@deslop/components/panes'
import {sectionOf} from '@deslop/components/sections'
import {colors} from '@deslop/components/tokens'
import {ChartBlock} from '@deslop/components/web/chart'
import {Button, IconButton} from '@deslop/components/web/controls'
import {Block} from '@deslop/components/web/detail'
import {Empty} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import type {BackOptions, PaneOptions} from '@deslop/components/web/shell'

import type {ScopeScreen} from '#app'
import {ScopeRoute} from '#reads'

import {SECTIONS} from '#activity/shared.ts'
import {appMark} from '#activity/web.ts'
import {deployLink, noRuns, runsTable} from '#list/web.ts'
import {metricDetail} from '#metrics/web.ts'
import {parentSearch} from '#operations/screen.ts'
import {traceContent} from '#traces/web.ts'

// A run: its root's name, then how it ended, its app, its duration and where it spent its time; its spans on one clock with a page turn where it has several, then its logs.
function runPage(h: WebHost, screen: ScopeScreen) {
	const found = screen.detail
	if (found.state !== 'ready') {
		return {
			bones: {rows: 6},
			code: true,
			content: Function.constUndefined,
			read: screen.detailRead,
			title: screen.pendingTitle
		}
	}
	const page = Number.increment(found.page)
	return {
		code: true,
		content: () => traceContent(h, found, {page: screen.disclosures.page, screen}),
		controls: [
			...Option.toArray(
				Option.map(screen.activeRow, row =>
					screen.openRuns(Button(h, {variant: 'ghost'}).children('Runs'), 'click', row.key)
				)
			),
			...Option.toArray(Option.map(found.app, app => deployLink(h, app))),
			...(found.pages > 1
				? [
						screen
							.turnTrace(
								IconButton(h, {...PAGE_TURNS.previous, disabled: found.page === 0}),
								'click',
								Number.decrement(found.page)
							)
							.key('previous'),
						screen
							.turnTrace(IconButton(h, {...PAGE_TURNS.next, disabled: page >= found.pages}), 'click', page)
							.key('next')
					]
				: [])
		],
		read: screen.detailRead,
		subtitle: found.pages > 1 ? `${found.heading.subtitle} · page ${page} of ${found.pages}` : found.heading.subtitle,
		title: found.heading.title
	} satisfies PaneOptions<never>
}

// Whether the URL opens something beside or over the section: a run, a metric or a route's runs.
export function detailOpen(screen: ScopeScreen) {
	return (
		Option.isSome(screen.route.search.trace) ||
		Option.isSome(screen.route.search.metric) ||
		Option.isSome(screen.route.search.operation)
	)
}

// Where Back leads, named by where it lands: a route's runs, the whole run a span was opened in, else the section.
export function parent(screen: ScopeScreen): BackOptions {
	const target = parentSearch(screen.route.search, {dismissed: false})
	const section = sectionOf(SECTIONS, 'overview')
	const run = Option.isSome(target.trace) ? 'Run' : section.label
	return {
		href: ScopeRoute.print(ScopeRoute.Home({search: target})),
		label: Option.isSome(target.operation) ? 'Runs' : run,
		press: screen.selection.back
	}
}

// The detail beside or over the list: a metric, a run, else a route's runs.
export function detail(h: WebHost, screen: ScopeScreen): PaneOptions<never> {
	const metric = Option.getOrUndefined(screen.metric)
	if (Predicate.isNotUndefined(metric)) return metricDetail(h, metric, screen.range)
	if (screen.detail.state !== 'empty' && (Option.isSome(screen.route.search.trace) || screen.defaultShown)) {
		return runPage(h, screen)
	}
	// A route's runs under its name and figures: the failed first, then the slowest; a run opens.
	const route = Option.getOrUndefined(screen.routeDetail)
	if (Predicate.isNotUndefined(route)) {
		return {
			code: true,
			content: () => [
				// Its p95 over the range against its usual, the part over it in the warning ink.
				...Option.toArray(
					Option.map(route.chart({error: colors.error, progress: colors.muted, warning: colors.warning}), chart =>
						Block(h, {key: 'chart'}).children(
							ChartBlock(h, {
								caption: chart.caption,
								chart: {
									down: [],
									// A scale of durations, so its p95 reads against it; the bars fill it however fast the route runs.
									grid: ms => durationOf(Duration.millis(ms)),
									height: 'clamp(96px, 16dvh, 160px)',
									label: `${route.title}, ${chart.caption}`,
									slots: chart.axis.moments.length,
									ticks: ticksOf(chart.axis, screen.range),
									up: chart.bars
								},
								total: Option.none()
							})
						)
					)
				),
				Array.isReadonlyArrayEmpty(route.runs) ? noRuns(h, screen.range) : runsTable(h, route.runs, {screen})
			],
			controls: deployLink(h, route.row.app),
			lead: appMark(h, route.row.app),
			read: route.read,
			subtitle: route.line,
			title: route.title
		}
	}
	if (detailOpen(screen)) {
		// A route or run no longer kept is a quiet state, not a failure, as the iPhone draws it.
		return {
			content: () =>
				Empty(h, {
					cause: 'Choose another route in Scope.',
					symbol: sectionOf(SECTIONS, 'overview').symbol,
					title: NOT_FOUND
				}),
			read: READY,
			title: NOT_FOUND
		} satisfies PaneOptions<never>
	}
	return {bones: {rows: 6}, content: Function.constUndefined, read: READY, title: ''}
}
