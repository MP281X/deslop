import {Array, Boolean, Cause, Function, HashMap, Number, Option, Order, Schema, pipe} from 'effect'
import type {DateTime} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'

import type {RowData} from '@deslop/components/model'
import {AuthError} from '@deslop/runtime/shared/auth'
import {countOf} from '@deslop/runtime/shared/format'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {ConnectionItem, McpUsageWindow, ServerId, failureMessage} from './contract.ts'
import type {McpUsageReport} from './contract.ts'

import {seriesOf} from '#usage/screen.ts'

type ReadError = typeof ReadError.Type
const ReadError = Schema.Union([AuthError, RpcClientError.RpcClientError, Schema.declare(Cause.isNoSuchElementError)])
const ServersRead = AsyncResult.Schema({error: ReadError, success: Schema.Array(ConnectionItem)})
const McpUsageRead = AsyncResult.Schema({error: ReadError, success: McpUsageWindow})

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

// Every server's calls summed into the slots the keys' spend uses.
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
	return seriesOf(window.range, at => pipe(calls, HashMap.get(at), Option.getOrElse(Function.constant(0))))
}

export type ServerRow = {readonly item: RowData; readonly id: ServerId; readonly action?: string}

export function serverRows(servers: readonly ConnectionItem[], usage: McpUsageReport): readonly ServerRow[] {
	const callsByServer = HashMap.fromIterable(
		Array.map(usage, entry => [entry.id, Number.sumAll(Array.map(entry.series, bucket => bucket.calls))] as const)
	)
	return pipe(
		servers,
		Array.sort(Order.mapInput(Order.Number, urgency)),
		Array.map(server => {
			const problem = serverProblem(server)
			if (problem !== undefined) {
				return {
					action: Boolean.match(server.status === 'Connected', {
						onFalse: Function.constant('Connect'),
						onTrue: Function.constant('Reconnect')
					}),
					id: server.id,
					item: {
						id: `server:${server.id}`,
						line: new URL(server.url).hostname,
						problem: {reason: problem, status: 'error' as const},
						title: server.name
					}
				}
			}
			return {
				id: server.id,
				item: {
					id: `server:${server.id}`,
					line: new URL(server.url).hostname,
					title: server.name,
					trailing: callsLabel(pipe(callsByServer, HashMap.get(server.id), Option.getOrElse(Function.constant(0))))
				}
			}
		})
	)
}
