import {Array, Number, Option, String, pipe} from 'effect'
import type {Duration} from 'effect'

import {Figure, countFormat, durationFigure, figureText, percentFigure} from '@deslop/components/format'
import {Control} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'

import type {ScopeScreen} from '#app'
import type {Search} from '#reads'
import {ScopeRoute} from '#reads'

import {metricSearch} from '#metrics/screen.ts'
import {SIDES, logSearch, select} from '#operations/screen.ts'
import type {ActiveOperation} from '#operations/screen.ts'
import {TraceId} from '#telemetry/contract.ts'
import type {AppName, OperationKey, SpanId} from '#telemetry/contract.ts'

// The list's toolbar: the apps to read, in a menu with the chosen one checked, beside the account's.
export function toolbarOf(screen: ScopeScreen) {
	if (!Array.isReadonlyArrayNonEmpty(screen.apps)) return screen.toolbar
	return {
		...screen.toolbar,
		actions: [
			Control.cases.Menu.make({
				id: 'apps',
				items: [
					Control.cases.Choice.make({
						checked: Option.isNone(screen.directorySource),
						id: 'all-apps',
						label: 'All apps'
					}),
					...Array.map(screen.apps, app =>
						Control.cases.Choice.make({checked: app.active, id: app.id, label: app.name})
					)
				],
				label: 'Apps',
				symbol: Option.some('line.3.horizontal.decrease')
			}),
			...screen.toolbar.actions
		]
	} satisfies ToolbarOptions
}

// The opened operation's heading over its runs: its app, name and the range's figures, of every run and not only the kept ones.
export function operationHeading(active: Option.Option<ActiveOperation>) {
	return Option.map(active, found => ({
		app: found.app.name,
		failures: found.operation.failures,
		key: {app: found.app.name, name: found.operation.name, runtime: found.operation.runtime},
		name: found.operation.name,
		p95: found.operation.p95Ms,
		runs: found.operation.count,
		side: SIDES[found.operation.runtime]
	}))
}

// The operation's figures as web and iPhone say them: its runs, its failed runs with their share of every run, its p95, and whether it is failing.
export function operationFigures(counts: {
	readonly failures: number
	readonly p95: Duration.Duration
	readonly runs: number
}) {
	const share = counts.failures / Number.max(1, counts.runs)
	return {
		failed: countFormat.format(counts.failures),
		failing: counts.failures > 0,
		// A moment without runs measured nothing, so its p95 is a dash rather than a zero.
		p95:
			counts.runs === 0
				? Figure.make({prefix: '', slot: 'duration', unit: '', value: '—'})
				: durationFigure(counts.p95),
		runs: countFormat.format(counts.runs),
		share,
		shareText: figureText(percentFigure(share * 100)),
		state:
			counts.failures > 0 ? {label: 'Failing', tone: 'error' as const} : {label: 'Passing', tone: 'healthy' as const}
	}
}

// Where the operation runs, such as `deploy · Server`, under its name in the detail's header.
export function operationLine(heading: Option.Option.Value<ReturnType<typeof operationHeading>>) {
	return pipe([heading.app, heading.side], Array.filter(String.isNonEmpty), Array.join(' · '))
}

// The URLs the web's rows link to: an operation, a run of the opened operation by its row's id, the trace or span a log was written in, and a metric in the chosen range.
export function linksOf(search: Search, active: Option.Option<OperationKey>) {
	return {
		log: (trace: TraceId, span: Option.Option<SpanId>) =>
			ScopeRoute.print(ScopeRoute.Home({search: logSearch(search, {span, trace})})),
		metric: (metric: {readonly app: AppName; readonly name: string}) =>
			ScopeRoute.print(ScopeRoute.Home({search: metricSearch(search, metric)})),
		operation: (key: OperationKey) =>
			ScopeRoute.print(
				ScopeRoute.Home({
					search: select(search, {operation: key, spanId: Option.none(), traceId: Option.none()}, 'Traces')
				})
			),
		run: (id: string) =>
			ScopeRoute.print(
				ScopeRoute.Home({
					search: Option.match(active, {
						onNone: () => search,
						onSome: operation =>
							select(
								search,
								{
									operation,
									spanId: Option.none(),
									traceId: Option.some(TraceId.make(String.slice(id, 'trace:'.length)))
								},
								'Trace'
							)
					})
				})
			)
	}
}
