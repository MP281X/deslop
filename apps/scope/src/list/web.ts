import {Array, Filter, Number, Option, Predicate} from 'effect'
import type {DateTime, Record} from 'effect'

import {inZone, middle} from '@deslop/components/format'
import {sectionOf} from '@deslop/components/sections'
import {Empty} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {quantity} from '@deslop/components/web/status'
import {Cell, Ends, Meta, Table, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'

import {SECTIONS} from '#activity/shared.ts'
import {operationFacesOf} from '#directory/screen.ts'
import type {RouteFace} from '#directory/screen.ts'
import type {OperationsAnswer} from '#search/contract.ts'
import {SEARCH_WORDS} from '#search/screen.ts'
import type {LogLevel} from '#telemetry/contract.ts'
import {logSummary} from '#telemetry/shared.ts'
import {TRACE_WORDS} from '#traces/screen.ts'
import type {runRow} from '#traces/screen.ts'
import {logTable} from '#traces/web.ts'

// The Overview's rows: a name with its line, the range's bars where the row has room, and the figure it answers with.
const ROW = {
	figure: {end: true, label: 'p95', width: '72px'},
	name: {label: 'Name', width: 'minmax(0, 1fr)'}
} satisfies Record<string, ColumnOptions>

const RUN = {
	duration: {end: true, label: 'Duration', width: 'minmax(104px, 168px)'},
	name: {label: 'Run', width: 'minmax(0, 1fr)'}
} satisfies Record<string, ColumnOptions>

const COLUMNS = [ROW.name, ROW.figure]

// A route in the answer to a tool.
function routeRow(h: WebHost, row: RouteFace) {
	// Ends keeps a short suffix. For a single long token there is no separator to cut at.
	const ends = Ends(h, row.name)
	return TableRow(h, {key: row.id, lines: 2, wrap: true}).children(
		Cell(h, ROW.name, {code: true, name: true}).children(
			Text(h, {ends: true, full: row.name, text: Predicate.isString(ends) ? middle(ends, 22) : row.name}),
			Meta(h, row.line, Option.none(), {tone: row.failing ? row.tone : undefined})
		),
		Cell(h, ROW.figure).children(Text(h, {text: row.figure, tone: row.tone === 'error' ? 'error' : undefined}))
	)
}

// What a route's runs say when it has none in the hour.
export function noRuns(h: WebHost, range: string) {
	return Empty(h, {symbol: sectionOf(SECTIONS, 'overview').symbol, title: TRACE_WORDS.noRuns(range)})
}

// The list_operations view keeps failures first across apps.
export function operationsView(h: WebHost, answer: {readonly apps: OperationsAnswer['apps']}, since: string) {
	const routes = operationFacesOf(answer)
	const [failing, rest] = Array.partition(
		routes,
		Filter.fromPredicate(row => row.failing)
	)
	if (Array.isReadonlyArrayEmpty(routes)) return noRuns(h, since)
	return Table(h, {
		columns: COLUMNS,
		headless: true,
		key: 'routes',
		label: 'Routes',
		rows: Array.map([...failing, ...rest], row => routeRow(h, row))
	})
}

// The search_logs view: the lines the model read, newest first, as the Logs section draws them.
export function logsView(
	h: WebHost,
	logs: readonly {readonly at: DateTime.Utc; readonly id: number; readonly level: LogLevel; readonly message: string}[],
	options: {readonly since: string; readonly text: string}
) {
	if (Array.isReadonlyArrayEmpty(logs)) {
		return Empty(h, {
			symbol: sectionOf(SECTIONS, 'overview').symbol,
			title: SEARCH_WORDS.noLogs(options.text, options.since)
		})
	}
	return logTable(h, {
		key: 'logs',
		rows: Array.map(logs, log => ({
			failed: log.level === 'error',
			id: `log:${log.id}`,
			level: log.level,
			text: logSummary(log.message, log.level),
			time: inZone(log.at, 'second')
		}))
	})
}

// The runs a search found, in the order it found them: each says when it started, its state word and why or how long ago, and its duration against the longest.
export function runsTable(h: WebHost, runs: readonly ReturnType<typeof runRow>[]) {
	const longest = Array.reduce(runs, 1, (most, item) => Number.max(most, item.ms))
	return Table(h, {
		columns: [RUN.name, RUN.duration],
		headless: true,
		key: 'runs',
		label: 'Runs',
		rows: Array.map(runs, item =>
			TableRow(h, {key: item.id, lines: 2, wrap: true}).children(
				Cell(h, RUN.name, {code: true, name: true}).children(Text(h, {text: item.title}), Meta(h, item.line)),
				Cell(h, RUN.duration).children(
					quantity(h, item.ms / longest, item.figure, item.state.tone === 'error' ? {tone: 'error'} : {})
				)
			)
		)
	})
}
