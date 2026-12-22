import {Array, Duration, Function, HashSet, Number, Option, Record, Struct, pipe} from 'effect'

import {momentLabel, ticksOf} from '@deslop/components/board'
import {NOT_FOUND, STATUS, countFormat, countOf, durationOf, inZone, middle} from '@deslop/components/format'
import {Control} from '@deslop/components/model'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {colors} from '@deslop/components/tokens'
import {Answer, AnswerLead} from '@deslop/components/web/answer'
import {ChartBlock, Spark} from '@deslop/components/web/chart'
import {Button} from '@deslop/components/web/controls'
import {Stack} from '@deslop/components/web/detail'
import {Empty} from '@deslop/components/web/feedback'
import {appHref} from '@deslop/components/web/links'
import {List} from '@deslop/components/web/list'
import type {ListColumnOptions} from '@deslop/components/web/list'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import type {PaneOptions} from '@deslop/components/web/shell'
import {Cell, Ends, Meta, RowTarget, RowUnder, Table, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'

import type {ScopeScreen} from '#app'
import {EVERYTHING, deployPath} from '#reads'

import {isUnknown, latencyBars, latencyPoints, placeId} from './screen.ts'
import type {AppFace} from './screen.ts'

import {SLOTS} from '#activity/contract.ts'
import {SECTIONS, STATE_INFO} from '#activity/shared.ts'
import {appMark} from '#activity/web.ts'
import type {RouteRow} from '#directory/screen.ts'
import {TRACE_WORDS} from '#traces/screen.ts'
import {StepRows} from '#traces/web.ts'

const APP = {
	name: {label: 'App', width: 'minmax(0, 1fr)'},
	runs: {end: true, label: 'Runs', width: '72px'}
} as const satisfies Record<string, ListColumnOptions>

// How much of a route's name the headline carries: one unbroken path never makes a narrow page wider than its pane. Its row has the whole.
const ROUTE_LETTERS = 36

// The routes listed before the rest take a press, so the list of apps under a narrow page stays near.
const ROUTES = 10

const ROUTE = {
	failed: {end: true, label: STATUS.failed, width: 'max-content'},
	median: {end: true, label: 'Median', optional: true, width: 'max-content'},
	name: {label: 'Route', width: 'minmax(0, 1fr)'},
	runs: {end: true, label: 'Runs', optional: true, width: 'max-content'},
	slowest: {end: true, label: 'p95', width: 'max-content'},
	trend: {label: 'Over the range', optional: true, width: 'minmax(0, 0.8fr)'}
} satisfies Record<string, ColumnOptions>

// A small chart's slots as its bars, with the ones that saw a failure marked.
function barsOf(values: readonly number[], failed: readonly number[]) {
	const marks = HashSet.fromIterable(failed)
	return {
		bars: true,
		marked: Array.map(values, (_, at) => HashSet.has(marks, at)),
		points: Array.map(values, Option.some)
	} as const
}

// How many of an app's runs failed, of how many, or just how many ran.
function runsText(app: AppFace) {
	const runs = countFormat.format(app.runs)
	return app.failures > 0 ? `${countFormat.format(app.failures)}/${runs}` : runs
}

// An app: its name with what is the matter beside it, over how long its runs took across the range while something is.
function appRow(h: WebHost, screen: ScopeScreen, app: AppFace) {
	const points = latencyPoints(app.bars)
	const failing = Option.isSome(app.tone)
	return TableRow(h, {key: placeId(app.app), wrap: true}).children(
		Cell(h, APP.name, {name: true}).children(
			appMark(h, app.app),
			RowTarget(
				h,
				{href: screen.links.place(app.app), open: link => screen.openPlace(link, ROW_OPEN, app.app)},
				{
					current: screen.page.place === app.app,
					label: Array.join(
						[
							app.title,
							...Option.toArray(app.cause),
							app.failures > 0
								? `${countFormat.format(app.failures)} of ${countOf(app.runs, 'run', 'runs')} failed`
								: countOf(app.runs, 'run', 'runs')
						],
						', '
					)
				}
			).children(Text(h, {text: app.title, tone: app.quiet ? 'inactive' : undefined})),
			...Option.toArray(Option.map(app.cause, cause => Text(h, {text: cause, tone: Option.getOrUndefined(app.tone)})))
		),
		Cell(h, APP.runs).children(Text(h, {text: runsText(app), tone: 'inactive'})),
		failing &&
			RowUnder(h).children(
				Spark(h, {
					...barsOf(points.points, points.toned),
					label: `${app.title}, slowest runs over the last ${screen.range}`,
					max: 1,
					tall: true,
					tone: Option.getOrUndefined(app.tone)
				})
			)
	)
}

function rowsOf(apps: readonly AppFace[]) {
	return Array.map(apps, app => ({...app, id: placeId(app.app)}))
}

// Every app, the ones that need a look over the rest.
export function appsPane(h: WebHost, screen: ScopeScreen) {
	const failing = Array.filter(screen.page.apps, app => Option.isSome(app.tone))
	const healthy = Array.filter(screen.page.apps, app => Option.isNone(app.tone))
	// The count takes no more than the longest one needs, at 7.5px a figure, so what is the matter keeps to one line.
	const figures = Array.reduce(screen.page.apps, 1, (most, app) => Number.max(most, runsText(app).length))
	return List(h, {
		columns: [APP.name, {...APP.runs, width: `${figures * 7.5}px`}],
		// Its row is marked either way; a page the URL names also brings it into view, which on a narrow page would scroll past the answer.
		current: Option.liftPredicate(placeId(screen.page.place), () => screen.opened),
		groups: [
			{count: failing.length, key: 'failing', rows: rowsOf(failing), title: STATE_INFO.failing.label},
			{count: healthy.length, key: 'healthy', rows: rowsOf(healthy), title: STATE_INFO.healthy.label}
		],
		key: 'apps',
		label: 'Apps',
		menu: app => ({
			choose: screen.rowAct,
			items: [
				Control.cases.Link.make({
					href: appHref('deploy', deployPath(app.app)),
					id: `deploy:${app.app}`,
					label: 'Open in Deploy',
					symbol: Option.some('arrow.up.right')
				})
			],
			label: app.title
		}),
		row: app => appRow(h, screen, app),
		rowHeight: 40
	})
}

// The run shown: when it ran and how it ended, then its steps, each opening what it holds.
function runBlock(h: WebHost, screen: ScopeScreen) {
	if (screen.page.runGone) return [Meta(h, TRACE_WORDS.runGone).key('gone')]
	return pipe(
		screen.page.run,
		Option.map(run => {
			const outcome = run.failed ? 'failed after' : 'took'
			return Stack(h)
				.key(`run:${run.id}`)
				.children(
					Meta(
						h,
						Array.join(
							[
								inZone(run.start, 'second'),
								// The headline already says how long a chosen run that passed took.
								...(run.chosen && !run.failed ? [] : [`${outcome} ${run.duration}`])
							],
							', '
						)
					),
					StepRows(h, run.rows, {disclosures: screen.disclosures, said: screen.page.lead.line}),
					run.hidden > 0 &&
						screen
							.showAllSteps(Button(h, {variant: 'ghost'}), 'click')
							.children(countOf(run.hidden, 'more step', 'more steps')),
					run.omitted > 0 && Meta(h, `${countOf(run.omitted, 'step', 'steps')} not shown`)
				)
		}),
		Option.toArray
	)
}

function routeRow(h: WebHost, screen: ScopeScreen, row: RouteRow) {
	const trend = Option.flatMap(screen.page.trends, Record.get(`${row.key.runtime}:${row.key.name}`))
	return TableRow(h, {key: row.id}).children(
		Cell(h, ROUTE.name, {code: true, name: true}).children(
			RowTarget(
				h,
				{href: screen.links.route(row), open: link => screen.openRoute(link, ROW_OPEN, row)},
				{current: Option.exists(screen.page.route, shown => shown.id === row.id), label: row.label}
			).children(Ends(h, row.name))
		),
		screen.page.place !== EVERYTHING &&
			Cell(h, ROUTE.trend).children(
				Spark(h, {
					...Option.match(trend, {onNone: () => barsOf([], []), onSome: found => barsOf(found.slots, found.failed)}),
					label: `${row.name} over the last ${screen.range}`,
					max: 100,
					pending: Option.isNone(screen.page.trends),
					tone: row.failing ? row.tone : 'warning'
				})
			),
		Cell(h, ROUTE.runs).children(Text(h, {text: countFormat.format(row.runs)})),
		Cell(h, ROUTE.failed).children(
			Text(h, {text: countFormat.format(row.failures), tone: row.failures > 0 ? row.tone : 'inactive'})
		),
		Cell(h, ROUTE.median).children(Text(h, {text: durationOf(row.p50)})),
		Cell(h, ROUTE.slowest).children(Text(h, {text: row.figure}))
	)
}

// The page of one app, or of every one: what is the matter, how long runs took, the run that shows it, and its routes.
export function pagePane(h: WebHost, screen: ScopeScreen): PaneOptions<never> {
	const page = screen.page
	const title = page.lead.title
	// Every app at once, and an app that ran nothing, lead with their name.
	const answered = !page.quiet && (page.place !== EVERYTHING || Option.exists(page.run, Struct.get('chosen')))
	// The route shown stays listed when it comes after the first ones.
	const routes = screen.allRoutes
		? page.routes
		: Array.filter(
				page.routes,
				(row, index) => index < ROUTES || Option.exists(page.route, shown => shown.id === row.id)
			)
	if (isUnknown(page.place)) {
		return {
			content: () =>
				Empty(h, {
					cause: `Scope reads no app called ${middle(page.place, ROUTE_LETTERS)}.`,
					symbol: STATE_SYMBOLS.missing,
					title: NOT_FOUND
				}),
			read: READY,
			title: NOT_FOUND
		}
	}
	return {
		content: () =>
			Answer(h).children(
				AnswerLead(h, {
					named: true,
					note: {
						text: Array.join(
							answered
								? [title, ...Option.toArray(Option.map(page.lead.route, name => middle(name, ROUTE_LETTERS)))]
								: Option.toArray(Option.map(page.missing, name => middle(name, ROUTE_LETTERS))),
							' · '
						),
						tone: Option.none()
					},
					value: {text: answered ? page.lead.line : title, tone: Option.none()}
				}),
				page.quiet && Empty(h, {symbol: SECTIONS[0].symbol, title: TRACE_WORDS.noRuns(screen.range)}),
				// How long the slowest runs took in each slot, a failure's in its state's ink; a bar opens the run behind it.
				...pipe(
					screen.page.chart,
					Option.filter(() => !screen.page.quiet),
					Option.map(chart => {
						const at = Option.getOrElse(chart.marked, () => Number.decrement(SLOTS))
						function slotAt(index: number) {
							return Array.findFirst(chart.latency, item => item.at === index)
						}
						const moment = momentLabel(chart, screen.range, at)
						return ChartBlock(h, {
							chart: {
								down: [],
								grid: ms => durationOf(Duration.millis(ms)),
								height: 'clamp(160px, 28dvh, 320px)',
								hover: {
									key: `latency:${page.place}:${screen.range}`,
									read: index =>
										pipe(
											slotAt(index),
											Option.map(found => ({
												label: momentLabel(chart, screen.range, index),
												note: found.failed ? {text: 'a run failed', tone: chart.tone} : undefined,
												value: durationOf(Duration.millis(found.ms))
											})),
											Option.toArray
										)
								},
								label: `${screen.page.lead.title}, slowest runs over the last ${screen.range}`,
								moment: {
									index: at,
									text: Option.match(slotAt(at), {
										onNone: () => `${moment}, no runs`,
										onSome: found =>
											`${moment}, ${durationOf(Duration.millis(found.ms))}${found.failed ? ', a run failed' : ''}`
									})
								},
								picked: Option.getOrUndefined(chart.marked),
								slots: SLOTS,
								ticks: ticksOf(
									{first: chart.first, moments: Array.makeBy(SLOTS, Function.identity), slot: chart.slot},
									screen.range
								),
								up: latencyBars(chart.latency, {
									failed: chart.tone === 'warning' ? colors.warning : colors.error,
									quiet: colors.quiet
								}),
								watch: screen.tapBar
							},
							total: Option.none()
						})
					}),
					Option.toArray
				),
				// The run and the routes under it land together, so neither pushes the other down.
				...(page.landing ? [] : runBlock(h, screen)),
				!page.landing &&
					Array.isReadonlyArrayNonEmpty(page.routes) &&
					Stack(h)
						.key('routes')
						.children(
							Table(h, {
								columns: [
									ROUTE.name,
									...(page.place === EVERYTHING ? [] : [ROUTE.trend]),
									ROUTE.runs,
									ROUTE.failed,
									ROUTE.median,
									ROUTE.slowest
								],
								key: 'table',
								label: 'Routes',
								rows: Array.map(routes, row => routeRow(h, screen, row))
							}),
							page.routes.length > routes.length &&
								screen
									.showAllRoutes(Button(h, {variant: 'ghost'}), 'click')
									.children(countOf(page.routes.length - routes.length, 'more route', 'more routes'))
						)
			),
		// The list of apps follows a narrow page that nothing opened, so that page waits for its answer whole.
		read: page.landing && !screen.opened && !PaneRead.is('Failed')(page.read) ? LOADING : page.read,
		title
	}
}
