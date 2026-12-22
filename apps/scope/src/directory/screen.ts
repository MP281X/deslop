import {Array, DateTime, Duration, Function, Option, Order, String, Struct, pipe} from 'effect'

import {appTitle} from '@deslop/components/components'
import {READING, countFormat, countOf, durationOf} from '@deslop/components/format'
import type {AppName, Runtime} from '@deslop/runtime/shared/activity'

import {STATE_INFO} from '#activity/shared.ts'
import {SIDES} from '#operations/screen.ts'
import type {OperationsAnswer} from '#search/contract.ts'
import {OperationKey, type OperationState, type Overview} from '#telemetry/contract.ts'
import {causeOf, OPERATION_STATE_RANK} from '#telemetry/shared.ts'

// How many of the slowest routes the Overview lists after what needs a look.
export const SLOWEST = 3

// What a route's line and figure are made of, from the page's overview or list_operations' answer alike.
export type RouteFigures = {
	readonly app: AppName
	readonly cause: Option.Option<string>
	readonly failures: number
	readonly name: string
	readonly p95: Duration.Duration
	readonly runs: number
	readonly state: OperationState
	readonly usual: Option.Option<Duration.Duration>
}

// A route's face, one anatomy on every surface and in the MCP view: its name, its state word when it needs a look, apart so a surface can set it in the state's ink, then its app and the figures that say why, and its p95.
export function routeFace(route: RouteFigures) {
	const title = appTitle(route.app)
	const runs = countOf(route.runs, 'run', 'runs')
	const failing = route.state !== 'healthy' && route.state !== 'slow'
	const failedCount = `${countFormat.format(route.failures)}/${countFormat.format(route.runs)} failed`
	const facts = failing
		? [failedCount, title, ...Option.toArray(route.cause)]
		: [title, ...Option.toArray(Option.map(route.usual, usual => `usually ${durationOf(usual)}`)), runs]
	const word =
		route.state === 'healthy' || route.state === 'failing' ? Option.none() : Option.some(STATE_INFO[route.state].label)
	const line = Array.join([...Option.toArray(word), ...facts], ' · ')
	const figure = durationOf(route.p95)
	return {
		app: route.app,
		appTitle: title,
		cause: route.cause,
		failedCount,
		failing,
		figure,
		label: `${route.name}, ${line}, p95 ${figure}`,
		line,
		name: route.name,
		tone: STATE_INFO[route.state].tone,
		word
	}
}

export type RouteFace = ReturnType<typeof routeFace> & {readonly id: string}

// The same name from two sides of an app says which it is.
function sidedName(name: string, runtime: Runtime, twins: number) {
	return twins > 1 && String.isNonEmpty(SIDES[runtime]) ? `${name} · ${SIDES[runtime]}` : name
}

export type RouteRow = ReturnType<typeof rowsOf>[number]

function rowsOf(overview: Overview, read: {readonly saved: boolean}) {
	return Array.flatMap(overview.apps, app => {
		const names = Array.groupBy(app.operations, Struct.get('name'))
		return Array.map(app.operations, operation => {
			// While the list is the saved copy, a failing route says its cause is on its way rather than nothing.
			const reading =
				read.saved && operation.state !== 'healthy' && operation.state !== 'slow'
					? Option.some(READING)
					: Option.none<string>()
			const key = OperationKey.make({app: app.name, name: operation.name, runtime: operation.runtime})
			return {
				...routeFace({
					app: app.name,
					cause: Option.firstSomeOf([Option.map(operation.telling.failure, causeOf), reading]),
					failures: operation.failures,
					name: sidedName(operation.name, operation.runtime, names[operation.name]?.length ?? 0),
					p95: operation.p95Ms,
					runs: operation.count,
					state: operation.state,
					usual: operation.usualMs
				}),
				failures: operation.failures,
				id: `route:${OperationKey.id(key)}` as const,
				key,
				p50: operation.p50Ms,
				p95: operation.p95Ms,
				// The run its row opens.
				run: operation.telling.id,
				runs: operation.count,
				state: operation.state,
				// When it last failed, which orders what needs a look.
				when: operation.telling.start
			}
		})
	})
}

// Worked out once an answer: a page asks for its rows many times over while a finger moves along its chart.
const liveRows = Function.memoize((overview: Overview) => rowsOf(overview, {saved: false}))
const savedRows = Function.memoize((overview: Overview) => rowsOf(overview, {saved: true}))

// Every route of the range as one row: its face, and the run it opens. A saved copy keeps no failure messages, so its failing routes say READING where the cause will land; a live read without one says none.
export function routeRowsOf(overview: Option.Option<Overview>, read: {readonly saved: boolean}) {
	return Option.match(overview, {onNone: Array.empty<RouteRow>, onSome: read.saved ? savedRows : liveRows})
}

// list_operations' answer as the Overview's route rows, in the order the model read them.
export function operationFacesOf(answer: {readonly apps: OperationsAnswer['apps']}) {
	return Array.flatMap(answer.apps, app => {
		const names = Array.groupBy(app.operations, Struct.get('name'))
		return Array.map(app.operations, operation => {
			const runtime = Option.getOrElse(operation.side, Function.constant('unknown' as const))
			return {
				...routeFace({
					app: app.app,
					cause: Option.map(operation.failure, causeOf),
					failures: Option.getOrElse(operation.failedTraces, Function.constant(0)),
					name: sidedName(operation.name, runtime, names[operation.name]?.length ?? 0),
					p95: operation.p95Ms,
					runs: operation.runs,
					state: operation.state,
					usual: operation.usualMs
				}),
				id: `route:${OperationKey.id(OperationKey.make({app: app.app, name: operation.name, runtime}))}`
			}
		})
	})
}

// What needs a look, the worst first and then the newest.
export function lookOf(rows: readonly RouteRow[]) {
	return pipe(
		rows,
		Array.filter(Struct.get('failing')),
		Array.sortBy(
			Order.mapInput(Order.Number, (row: RouteRow) => OPERATION_STATE_RANK[row.state]),
			Order.mapInput(Order.flip(DateTime.Order), (row: RouteRow) => row.when)
		)
	)
}

// The slowest routes that need no look, by p95, so "any slow routes?" has an answer even when everything is ok.
export function slowestOf(rows: readonly RouteRow[]) {
	return pipe(
		rows,
		Array.filter(row => !row.failing && row.runs > 0),
		Array.sortWith(row => Duration.toMillis(row.p95), Order.flip(Order.Number)),
		Array.take(SLOWEST)
	)
}
