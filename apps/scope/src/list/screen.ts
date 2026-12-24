import {Array, Function, Option, String, Struct} from 'effect'
import type {Duration, Record} from 'effect'

import {appTitle} from '@deslop/components/components'
import {countFormat, countOf, durationOf, noneFor, noneWithin} from '@deslop/components/format'
import type {Tone} from '@deslop/components/tokens'
import type {AppName, Runtime} from '@deslop/runtime/shared/activity'

import type {OperationsAnswer} from '#search/contract.ts'
import {OperationKey} from '#telemetry/contract.ts'
import type {OperationState} from '#telemetry/contract.ts'
import {causeOf} from '#telemetry/shared.ts'

const STATE_INFO = {
	failing: {label: 'Failing', tone: 'error'},
	healthy: {label: 'Healthy', tone: 'healthy'},
	partial: {label: 'Partial failure', tone: 'warning'},
	recovered: {label: 'Recovered', tone: 'warning'},
	slow: {label: 'Slower than usual', tone: 'warning'}
} as const satisfies Record<OperationState, {readonly label: string; readonly tone: Tone}>

// What an answer with no rows says.
export const LIST_WORDS = {
	noLogs: (query: string, range: string) =>
		String.isEmpty(query) ? noneWithin('logs', range) : noneFor('logs', query),
	noRuns: (range: string) => noneWithin('runs', range)
} as const

export const SIDES: Record<Runtime, string> = {mobile: 'iOS', server: 'Server', unknown: '', web: 'Web'}

// What a route's line and figure are made of.
type RouteFigures = {
	readonly app: AppName
	readonly cause: Option.Option<string>
	readonly failures: number
	readonly name: string
	readonly p95: Duration.Duration
	readonly runs: number
	readonly state: OperationState
	readonly usual: Option.Option<Duration.Duration>
}

// A route's face, one anatomy its name, its state word when it needs a look, apart so a surface can set it in the state's ink, then its app and the figures that say why, and its p95.
function routeFace(route: RouteFigures) {
	const title = appTitle(route.app)
	const runs = countOf(route.runs, 'run', 'runs')
	const failing = route.state !== 'healthy' && route.state !== 'slow'
	const facts = failing
		? [
				`${countFormat.format(route.failures)}/${countFormat.format(route.runs)} failed`,
				title,
				...Option.toArray(route.cause)
			]
		: [title, ...Option.toArray(Option.map(route.usual, usual => `usually ${durationOf(usual)}`)), runs]
	const line = Array.join(
		[...(route.state === 'healthy' || route.state === 'failing' ? [] : [STATE_INFO[route.state].label]), ...facts],
		' · '
	)
	const figure = durationOf(route.p95)
	return {
		app: route.app,
		appTitle: title,
		cause: route.cause,
		failing,
		figure,
		label: `${route.name}, ${line}, p95 ${figure}`,
		line,
		name: route.name,
		tone: STATE_INFO[route.state].tone
	}
}

export type RouteFace = ReturnType<typeof routeFace> & {readonly id: string}

// The same name from two sides of an app says which it is.
function sidedName(name: string, runtime: Runtime, twins: number) {
	return twins > 1 && String.isNonEmpty(SIDES[runtime]) ? `${name} · ${SIDES[runtime]}` : name
}

// list_operations' answer as rows, in the order the model read them.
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
