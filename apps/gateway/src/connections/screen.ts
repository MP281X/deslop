import type {DateTime} from 'effect'
import {Array, Boolean, Function, Option, Order, Record, Schema, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import type {RowData} from '@deslop/components/model'
import {countOf} from '@deslop/runtime/shared/format'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {GatewayReadFailure} from '#reads'

import {artwork} from './artwork.gen.ts'
import {McpUsageWindow, ServerId, WatchedConnection, failureMessage} from './contract.ts'
import type {ConnectionItem} from './contract.ts'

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

export type ServerRow = {
	readonly addedAt: DateTime.Utc
	readonly action?: string
	// What the server's page says under its name: its host.
	readonly detail: string
	// Why the last connect failed, for the server's page to say beside Retry.
	readonly failure?: string
	readonly id: ServerId
	readonly item: RowData
	readonly mark?: ReturnType<typeof markOf>
	// Its connection as the server's page leads with it, such as `Connected` or why it is not.
	readonly state: string
}

function lastSeenTools(server: WatchedConnection, available: boolean) {
	const tools = Boolean.match(server.tools === 1, {
		onFalse: () => `${countOf(server.tools)} tools`,
		onTrue: Function.constant('1 tool')
	})
	if (available) return tools
	if (server.tools > 0) return `${tools} last seen`
	return undefined
}

export function serverRows(
	servers: readonly WatchedConnection[],
	feedback?: {failed: boolean; id: ServerId; text: string}
): readonly ServerRow[] {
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
			const entry = Option.getOrUndefined(
				Option.filter(Option.fromUndefinedOr(feedback), found => found.id === server.id)
			)
			const note = entry?.text
			const summary = pipe(
				Boolean.match(problem === undefined, {
					onFalse: () => [lastSeenTools(server, false), server.host, note],
					onTrue: () => [note ?? server.status, lastSeenTools(server, true)]
				}),
				Array.filter(value => value !== undefined),
				Array.join(' · ')
			)
			return {
				addedAt: server.addedAt,
				...(problem !== undefined && {
					action: Boolean.match(server.status === 'Connected', {
						onFalse: Function.constant('Connect'),
						onTrue: Function.constant('Reconnect')
					})
				}),
				detail: server.host,
				...(entry?.failed === true && {failure: entry.text}),
				id: server.id,
				item: {
					id: server.id,
					line: server.host,
					...(problem !== undefined && {problem: {reason: problem, status: 'error' as const}}),
					summary,
					title: server.name
				},
				mark: markOf(server),
				// A failed connect is the page's notice, so the line keeps the server's own state.
				state: Boolean.match(entry?.failed === true, {
					onFalse: () => note ?? problem ?? server.status,
					onTrue: () => problem ?? server.status
				})
			}
		})
	)
}
