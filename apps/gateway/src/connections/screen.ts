import {Array, Boolean, DateTime, Duration, Function, HashMap, Number, Option, Order, Schema, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import type {RowData} from '@deslop/components/model'
import {countOf} from '@deslop/runtime/shared/format'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {GatewayReadFailure} from '#reads'

import {McpUsageWindow, ServerId, WatchedConnection, failureMessage} from './contract.ts'
import type {ConnectionItem, McpUsageReport, ServerIdentity} from './contract.ts'

const ServersRead = AsyncResult.Schema({error: GatewayReadFailure, success: Schema.Array(WatchedConnection)})
const McpUsageRead = AsyncResult.Schema({error: GatewayReadFailure, success: McpUsageWindow})

export const connectionsFields = {mcpUsage: McpUsageRead, servers: ServersRead}
export const connectionsMessages = {
	McpUsage: {period: TimeFrame, result: McpUsageRead},
	Perform: {id: ServerId},
	Servers: {result: ServersRead}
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

function callsLabel(calls: number) {
	const unit = Boolean.match(calls === 1, {onFalse: Function.constant('calls'), onTrue: Function.constant('call')})
	return `${countOf(calls)} ${unit}`
}

// One value per source bucket, with the original duration.
export function callsSeries(window: McpUsageWindow) {
	const calls = pipe(
		window.report,
		Array.flatMap(entry => entry.series),
		Array.reduce(HashMap.empty<DateTime.Utc, number>(), (sums, bucket) =>
			HashMap.set(
				sums,
				bucket.at,
				bucket.calls + pipe(sums, HashMap.get(bucket.at), Option.getOrElse(Function.constant(0)))
			)
		)
	)
	return Array.makeBy(window.range.count, index =>
		pipe(
			calls,
			HashMap.get(DateTime.addDuration(window.range.from, Duration.times(window.range.size, index))),
			Option.getOrElse(Function.constant(0))
		)
	)
}

export type ServerRow = {readonly item: RowData; readonly id: ServerId; readonly action?: string}

function reportKey(server: ServerIdentity) {
	return [server.id, server.generation] as const
}

export function serverRows(
	servers: readonly WatchedConnection[],
	usage?: McpUsageReport,
	feedback?: {id: ServerId; text: string}
): readonly ServerRow[] {
	const callsByServer = HashMap.fromIterable(
		Array.map(
			usage ?? [],
			entry => [reportKey(entry), Number.sumAll(Array.map(entry.series, bucket => bucket.calls))] as const
		)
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
			const calls = pipe(HashMap.get(callsByServer, reportKey(server)), Option.map(callsLabel), Option.getOrUndefined)
			if (problem !== undefined) {
				const details = pipe(
					[server.host, calls, note],
					Array.filter(value => value !== undefined),
					Array.join(' · ')
				)
				return {
					action: Boolean.match(server.status === 'Connected', {
						onFalse: Function.constant('Connect'),
						onTrue: Function.constant('Reconnect')
					}),
					id: server.id,
					item: {
						id: `server:${server.id}`,
						line: server.host,
						problem: {reason: problem, status: 'error' as const},
						summary: details,
						title: server.name
					}
				}
			}
			return {
				id: server.id,
				item: {
					id: `server:${server.id}`,
					line: server.host,
					summary: note ?? server.status,
					title: server.name,
					...(calls !== undefined && {trailing: calls})
				}
			}
		})
	)
}
