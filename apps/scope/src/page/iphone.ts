import {Array, Function, Option, Predicate, String, pipe} from 'effect'

import {NOT_FOUND, countFormat, countOf, inZone, middle} from '@deslop/components/format'
import type {ItemMarkOptions} from '@deslop/components/native/mark'
import {MirrorChart, boardAxis} from '@deslop/components/native/mirror'
import {Modifier} from '@deslop/components/native/modifiers'
import {rowList} from '@deslop/components/native/rows'
import type {RowOptions, RowSectionOptions} from '@deslop/components/native/rows'
import type {SidebarItemOptions} from '@deslop/components/native/sidebar'
import {listMessage, loadingView, unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {PaneRead, paneProblem} from '@deslop/components/panes'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {APP_TINTS, iphonePalettes} from '@deslop/components/tokens'

import type {ScopeScreen} from '#app'
import {EVERYTHING} from '#reads'

import {ALL_STEPS, failureOf, isUnknown, latencyBars, latencyPoints, placeId, type AppFace} from './screen.ts'

import {SLOTS} from '#activity/contract.ts'
import {SECTIONS, sourceMark} from '#activity/shared.ts'
import type {RouteRow} from '#directory/screen.ts'
import {TRACE_WORDS} from '#traces/screen.ts'

// How much of a cause fits beside an app's name; its page says the whole of it.
const CAUSE_ROOM = 22

// How much of a route's name fits a folded row; the middle goes first, as its end tells it from the next.
const ROUTE_LETTERS = 26

const CHART = {narrow: 158, wide: 170} as const

function appMark(app: AppFace['app']) {
	return Option.match(Option.fromUndefinedOr(sourceMark(app)), {
		onNone: () => ({kind: 'symbol', symbol: 'terminal'}) satisfies ItemMarkOptions,
		onSome: source => ({kind: 'logo', source}) satisfies ItemMarkOptions
	})
}

function failuresOf(app: AppFace) {
	if (app.failures === 0) return app.quiet ? 'no runs' : 'no failures'
	return `${countFormat.format(app.failures)} of ${countOf(app.runs, 'run', 'runs')} failed`
}

// The sidebar's stops: every app at once, then each with its failures, the ones that need a look first.
export function sidebarItems(screen: ScopeScreen) {
	return [
		{
			id: EVERYTHING,
			mark: {kind: 'symbol', symbol: 'waveform.path.ecg'},
			title: 'Everything'
		} satisfies SidebarItemOptions,
		...Array.map(screen.page.apps, app => ({
			count: app.failures > 0 ? app.failures : undefined,
			dimmed: app.quiet,
			id: placeId(app.app),
			label: `${app.title}, ${failuresOf(app)}`,
			mark: appMark(app.app),
			title: app.title
		}))
	]
}

// An app in the list: its name and what is the matter, over how long its runs took across the range.
function appRow(app: AppFace) {
	const tone = Option.getOrUndefined(app.tone)
	const cause = Option.getOrUndefined(app.cause)
	return {
		acts: [{id: `deploy:${app.app}`, label: 'Open in Deploy', symbol: 'arrow.up.right'}],
		chart: {bars: true, ...latencyPoints(app.bars), ...(Predicate.isNotUndefined(tone) && {tone})},
		dimmed: app.quiet,
		id: placeId(app.app),
		label: Array.join([app.title, failuresOf(app), ...Option.toArray(app.cause)], ', '),
		mark: appMark(app.app),
		title: app.title,
		value:
			Predicate.isNotUndefined(cause) && String.length(cause) > CAUSE_ROOM
				? `${String.trimEnd(String.slice(cause, 0, CAUSE_ROOM))}…`
				: cause,
		valueTone: tone
	} satisfies RowOptions
}

// A route in the list: its name, why it fails unless the page already leads with that, and its p95.
function routeListRow(row: RouteRow, options: {readonly named: boolean; readonly said: boolean}) {
	return {
		id: row.id,
		label: row.label,
		line: row.failing && !options.said ? failureOf(row) : undefined,
		lineTone: row.failing ? row.tone : undefined,
		rest: options.named ? ` · ${row.appTitle}` : undefined,
		title: middle(row.name, ROUTE_LETTERS),
		value: row.figure
	}
}

// The run's steps: each its name and how long it took over its place within the run, the one that broke it in its state's ink.
function stepsSection(screen: ScopeScreen) {
	if (screen.page.runGone) return [{id: 'steps', rows: [{id: 'steps:gone', still: true, title: TRACE_WORDS.runGone}]}]
	return pipe(
		screen.page.run,
		Option.map(run => ({
			id: 'steps',
			rows: [
				...Array.map(run.rows, step => {
					const tone = step.state === 'failed' ? screen.page.tone : undefined
					return {
						id: `step:${step.id}`,
						label: step.label,
						span: {from: step.left, to: step.left + step.fraction, tone},
						still: true,
						strong: step.state === 'failed',
						title: middle(step.span.name, ROUTE_LETTERS),
						value: step.value,
						valueTone: tone
					} satisfies RowOptions
				}),
				...(run.hidden > 0 ? [{id: ALL_STEPS, title: countOf(run.hidden, 'more step', 'more steps')}] : []),
				...(run.omitted > 0
					? [{id: 'steps:omitted', still: true, title: `${countOf(run.omitted, 'step', 'steps')} not shown`}]
					: [])
			],
			title: run.chosen ? inZone(run.start, 'second') : undefined
		})),
		Option.toArray
	)
}

// The page of one app, or of every one: what is the matter, how long runs took, the run that shows it, and where else to look.
export function pageList(screen: ScopeScreen, theme: Theme, layout: {readonly beside: boolean}) {
	const page = screen.page
	const every = page.place === EVERYTHING
	const chosen = Option.isSome(screen.route.search.operation)
	const palette = iphonePalettes[theme.scheme]
	if (isUnknown(page.place)) {
		return unavailable<never>(system, {
			cause: 'Choose an app in the sidebar.',
			symbol: STATE_SYMBOLS.missing,
			title: NOT_FOUND
		})
	}
	return Option.match(paneProblem(page.read), {
		onNone: () => {
			if (PaneRead.is('Loading')(page.read)) return loadingView<never>(system, {figure: true, grouped: true})
			return rowList<never>({
				accent: APP_TINTS.scope[theme.scheme],
				choose: screen.rowAct,
				key: 'page',
				lead: {
					line: page.notice ?? (page.quiet ? Option.getOrUndefined(page.missing) : page.lead.line),
					lineTone: Predicate.isUndefined(page.notice) ? Option.getOrUndefined(page.lead.tone) : undefined,
					title: page.lead.title
				},
				open: screen.openRow,
				place: `${page.place}:${screen.range}:${Option.getOrElse(screen.route.search.operation, Function.constant(''))}`,
				refresh: screen.retry,
				sections: [
					...pipe(
						screen.page.chart,
						Option.filter(() => !page.quiet),
						Option.map(
							chart =>
								({
									content: system
										.Column<never>()
										.key('latency')
										.prop('modifiers', [
											Modifier.cases.frame.make({height: Option.some(layout.beside ? CHART.wide : CHART.narrow)}),
											Modifier.cases.dynamicTypeSize.make({max: 'xxxLarge'})
										])
										.children(
											screen.slideBar(
												MirrorChart<never>({
													down: [],
													label: `${screen.page.lead.title}, slowest runs over the last ${screen.range}`,
													marked: Option.getOrUndefined(chart.marked),
													...boardAxis(
														{first: chart.first, moments: Array.makeBy(SLOTS, Function.identity), slot: chart.slot},
														screen.range
													),
													unit: 'duration',
													up: latencyBars(chart.latency, {
														failed: palette[chart.tone === 'warning' ? 'warning' : 'error'],
														quiet: palette.ink3
													})
												}),
												'scrub',
												chart.first
											)
										),
									id: 'latency'
								}) satisfies RowSectionOptions<never>
						),
						Option.toArray
					),
					...stepsSection(screen),
					...(every ? [{id: 'apps', rows: Array.map(screen.page.apps, appRow), shown: 'narrow' as const}] : []),
					{
						id: 'routes',
						// The one chosen stands above with its steps; one the page only shows by itself still opens from here.
						rows: pipe(
							page.routes,
							Array.filter(row => !(chosen && Option.exists(page.route, shown => shown.id === row.id))),
							Array.map(row =>
								routeListRow(row, {named: every, said: Option.exists(page.route, shown => shown.id === row.id)})
							)
						),
						...(every && {shown: 'wide' as const})
					},
					...(page.quiet
						? [
								{
									content: listMessage<never>(system, {
										symbol: SECTIONS[0].symbol,
										title: TRACE_WORDS.noRuns(screen.range)
									}),
									id: 'none'
								}
							]
						: [])
				],
				theme
			})
		},
		onSome: problem =>
			unavailable<never>(system, {
				cause: problem.cause,
				retry: problem.retry ? screen.retry : undefined,
				symbol: STATE_SYMBOLS.failed,
				title: problem.title
			})
	})
}

// The apps beside the page on the open Duo, the one shown lit.
export function appList(screen: ScopeScreen, theme: Theme) {
	return rowList<never>({
		accent: APP_TINTS.scope[theme.scheme],
		choose: screen.rowAct,
		key: 'apps',
		open: screen.openRow,
		sections: [{id: 'apps', rows: Array.map(screen.page.apps, appRow)}],
		selected: placeId(screen.page.place),
		theme
	})
}
