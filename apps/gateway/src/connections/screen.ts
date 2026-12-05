import {
	Array,
	Boolean,
	DateTime,
	Duration,
	Equal,
	Function,
	HashMap,
	Number,
	Option,
	Order,
	Record,
	Schema,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {HOUR} from '@deslop/components/chart'
import type {HistoryOptions} from '@deslop/components/components'
import type {RowData} from '@deslop/components/model'
import {countOf} from '@deslop/runtime/shared/format'
import {TimeFrame, timeFrameLabel} from '@deslop/runtime/shared/time'

import {GatewayReadFailure} from '#reads'

import {artwork} from './artwork.gen.ts'
import {McpUsageWindow, ServerId, WatchedConnection, failureMessage} from './contract.ts'
import type {ConnectionItem, McpUsageServer, ServerIdentity} from './contract.ts'

import type {UsageRange} from '#usage/contract.ts'
import {bucketReadings, chartRuler, seriesOf, usageWindow} from '#usage/screen.ts'

const ServersRead = AsyncResult.Schema({error: GatewayReadFailure, success: Schema.Array(WatchedConnection)})
const McpUsageRead = AsyncResult.Schema({error: GatewayReadFailure, success: McpUsageWindow})
export const connectionsFields = {mcpUsage: McpUsageRead, servers: ServersRead}
export const connectionsMessages = {
	McpUsage: {period: TimeFrame, result: McpUsageRead},
	Perform: {id: ServerId},
	Servers: {result: ServersRead}
}

// What stands for each server by the host it really answers on: our own app's icon at its `<app>.mp281x.xyz`, else the official logo of the service at its own host. The icons are small pixel art.
const MARKS: Readonly<Record<string, {readonly pixel: boolean; readonly source: string}>> = {
	'api.mobbin.com': {pixel: false, source: artwork.mobbin},
	'app.dualos.ai': {pixel: false, source: artwork.dual},
	'auth.mp281x.xyz': {pixel: true, source: artwork.auth},
	'deploy.mp281x.xyz': {pixel: true, source: artwork.deploy},
	'gateway.mp281x.xyz': {pixel: true, source: artwork.gateway},
	'opm.mp281x.xyz': {pixel: true, source: artwork.opm},
	'scope.mp281x.xyz': {pixel: true, source: artwork.scope},
	'stash.mp281x.xyz': {pixel: true, source: artwork.stash},
	'trips.mp281x.xyz': {pixel: true, source: artwork.trips}
}

// A server's logo, or none for a server nobody has a logo for or one still unread.
export function markOf(server?: {readonly host: string}) {
	if (server === undefined) return undefined
	return Option.getOrUndefined(Record.get(MARKS, server.host))
}

function countLabel(value: number, unit: string) {
	if (value === 1) return `1 ${unit}`
	return `${countOf(value)} ${unit}s`
}

// One value per source bucket, with the original duration.
export function series(window: McpUsageWindow, report: readonly McpUsageServer[]) {
	const calls = pipe(
		report,
		Array.flatMap(entry => entry.series),
		Array.reduce(HashMap.empty<DateTime.Utc, number>(), (sums, bucket) =>
			HashMap.set(
				sums,
				bucket.at,
				bucket.calls + pipe(sums, HashMap.get(bucket.at), Option.getOrElse(Function.constant(0)))
			)
		)
	)
	return seriesOf(window.range, at => pipe(calls, HashMap.get(at), Option.getOrElse(Function.constant(0))))
}

// Compare a row's buckets to its own peak. Adjacent equal buckets make one stroke.
function callTrend(range: UsageRange, values: readonly number[]) {
	const peak = Array.reduce(values, 1, Number.max)
	const readings = bucketReadings(
		range,
		Array.map(values, value => Option.some(4 + (92 * value) / peak))
	)
	if (!Array.isArrayNonEmpty(readings)) return []
	const start = DateTime.toEpochMillis(range.from)
	const scale = Duration.toMillis(HOUR) / Duration.toMillis(usageWindow(range).duration)
	function position(time: DateTime.Utc) {
		return DateTime.makeUnsafe((DateTime.toEpochMillis(time) - start) * scale)
	}
	return pipe(
		readings,
		Array.groupWith((left, right) => Equal.equals(left.value, right.value)),
		Array.map(group => ({
			from: position(Array.headNonEmpty(group).from),
			time: position(Array.lastNonEmpty(group).time),
			value: Array.headNonEmpty(group).value
		}))
	)
}

export function callsChart(frame: TimeFrame, range: UsageRange, values: readonly number[]): HistoryOptions {
	const peak = Array.reduce(values, 0, Number.max)
	return {
		...usageWindow(range),
		empty: 'No calls',
		pointKey: `calls:${frame}`,
		pointLabel: 'Calls',
		readings: Boolean.match(peak === 0, {
			onFalse: () => bucketReadings(range, Array.map(values, Option.some)),
			onTrue: Array.empty
		}),
		restarts: [],
		ruler: chartRuler(frame, range),
		summary: Boolean.match(peak === 0, {
			onFalse: () => `Peak ${countOf(peak)} · ${Duration.format(range.size)} buckets · Current bucket (partial)`,
			onTrue: Function.constant('')
		}),
		title: `Calls · ${timeFrameLabel(frame)}`,
		unit: ''
	}
}

export type ServerRow = {
	readonly action?: string
	// What the server's page says under its name: its tools and host.
	readonly detail: string
	readonly generation: ServerIdentity['generation']
	readonly id: ServerId
	readonly item: RowData
	readonly mark?: ReturnType<typeof markOf>
	// Its connection as the server's page leads with it, such as `Connected` or why it is not.
	readonly state: string
	readonly trend?: ReturnType<typeof callTrend>
}

function reportKey(server: ServerIdentity) {
	return [server.id, server.generation] as const
}

function lastSeenTools(server: WatchedConnection, available: boolean) {
	const tools = countLabel(server.tools, 'tool')
	if (available) return tools
	if (server.tools > 0) return `${tools} last seen`
	return undefined
}

export function serverRows(
	servers: readonly WatchedConnection[],
	usage?: McpUsageWindow,
	feedback?: {id: ServerId; text: string}
): readonly ServerRow[] {
	const callsByServer = HashMap.fromIterable(
		Array.map(usage?.report ?? [], entry => [reportKey(entry), entry] as const)
	)
	return pipe(
		servers,
		Array.sort(
			Order.mapInput(Order.Number, (server: ConnectionItem) => {
				if (server.status === 'Expired' || Option.isSome(server.error)) return 0
				if (server.status === 'Not connected') return 1
				return 2
			})
		),
		Array.map(server => {
			const problem = Boolean.match(server.status === 'Expired', {
				onFalse: () =>
					Option.getOrUndefined(
						pipe(
							server.error,
							Option.map(failureMessage),
							Option.orElse(() => Option.liftPredicate(server.status, status => status === 'Not connected'))
						)
					),
				onTrue: Function.constant('Authorization expired')
			})
			const note = pipe(
				Option.fromUndefinedOr(feedback),
				Option.filter(entry => entry.id === server.id),
				Option.map(entry => entry.text),
				Option.getOrUndefined
			)
			const calls = pipe(
				HashMap.get(callsByServer, reportKey(server)),
				Option.flatMap(row => {
					if (usage === undefined) return Option.none()
					return Option.some({
						label: countLabel(Number.sumAll(Array.map(row.series, bucket => bucket.calls)), 'call'),
						trend: callTrend(usage.range, series(usage, [row]))
					})
				}),
				Option.getOrUndefined
			)
			const summary = pipe(
				Boolean.match(problem === undefined, {
					onFalse: () => [lastSeenTools(server, false), calls?.label, server.host, note],
					onTrue: () => [note ?? server.status, lastSeenTools(server, true), calls?.label]
				}),
				Array.filter(value => value !== undefined),
				Array.join(' · ')
			)
			return {
				...(problem !== undefined && {
					action: Boolean.match(server.status === 'Connected', {
						onFalse: Function.constant('Connect'),
						onTrue: Function.constant('Reconnect')
					})
				}),
				detail: pipe(
					[lastSeenTools(server, problem === undefined), server.host],
					Array.filter(value => value !== undefined),
					Array.join(' · ')
				),
				generation: server.generation,
				id: server.id,
				item: {
					id: server.id,
					line: server.host,
					...(problem !== undefined && {problem: {reason: problem, status: 'error' as const}}),
					summary,
					title: server.name
				},
				mark: markOf(server),
				state: note ?? problem ?? server.status,
				...(calls !== undefined && {trend: calls.trend})
			}
		})
	)
}
