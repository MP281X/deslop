import {Array, Boolean, Function, HashMap, Number, Option, Order, Schema, pipe} from 'effect'
import type {DateTime} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import type {RowData} from '@deslop/components/model'
import {countOf} from '@deslop/runtime/shared/format'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {GatewayReadFailure} from '#reads'

import {McpUsageWindow, ServerId, ServerIdentity, ServerTools, WatchedConnection, failureMessage} from './contract.ts'
import type {ConnectionItem, McpUsageServer} from './contract.ts'

import {callTrend, seriesOf} from '#usage/screen.ts'

const ServersRead = AsyncResult.Schema({error: GatewayReadFailure, success: Schema.Array(WatchedConnection)})
const McpUsageRead = AsyncResult.Schema({error: GatewayReadFailure, success: McpUsageWindow})
const ToolsRead = AsyncResult.Schema({error: GatewayReadFailure, success: ServerTools})
const openedToolsFields = {...ServerIdentity.fields, result: ToolsRead}

export const connectionsFields = {
	mcpUsage: McpUsageRead,
	openedTools: Schema.UndefinedOr(Schema.Struct(openedToolsFields)),
	servers: ServersRead
}
export const connectionsMessages = {
	McpUsage: {period: TimeFrame, result: McpUsageRead},
	Perform: {id: ServerId},
	Servers: {result: ServersRead},
	Tools: openedToolsFields
}

function serverProblem(server: ConnectionItem) {
	if (server.status === 'Expired') return 'Authorization expired'
	return Option.match(server.error, {
		onNone: () => {
			if (server.status === 'Not connected') return 'Not connected'
			return undefined
		},
		onSome: failureMessage
	})
}

function urgency(server: ConnectionItem) {
	if (server.status === 'Expired' || Option.isSome(server.error)) return 0
	if (server.status === 'Not connected') return 1
	return 2
}

function countLabel(value: number, unit: string) {
	if (value === 1) return `1 ${unit}`
	return `${countOf(value)} ${unit}s`
}

// One value per source bucket, with the original duration.
function series(window: McpUsageWindow, report: readonly McpUsageServer[]) {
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

export function callsSeries(window: McpUsageWindow) {
	return series(window, window.report)
}

export type ServerRow = {
	readonly action?: string
	readonly id: ServerId
	readonly item: RowData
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

function callsFor(entry: Option.Option<McpUsageServer>, usage?: McpUsageWindow) {
	if (usage === undefined) return undefined
	return pipe(
		entry,
		Option.map(row => ({
			label: countLabel(Number.sumAll(Array.map(row.series, bucket => bucket.calls)), 'call'),
			trend: callTrend(usage.range, series(usage, [row]))
		})),
		Option.getOrUndefined
	)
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
		Array.sort(Order.mapInput(Order.Number, urgency)),
		Array.map(server => {
			const problem = serverProblem(server)
			const note = pipe(
				Option.fromUndefinedOr(feedback),
				Option.filter(entry => entry.id === server.id),
				Option.map(entry => entry.text),
				Option.getOrUndefined
			)
			const calls = callsFor(HashMap.get(callsByServer, reportKey(server)), usage)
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
				id: server.id,
				item: {
					id: server.id,
					line: server.host,
					...(problem !== undefined && {problem: {reason: problem, status: 'error' as const}}),
					summary,
					title: server.name
				},
				...(calls !== undefined && {trend: calls.trend})
			}
		})
	)
}
