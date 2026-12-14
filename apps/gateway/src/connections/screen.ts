import type {DateTime} from 'effect'
import {Array, Option, Order, Record, Schema, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {appMarks} from '@deslop/components/marks'
import type {Tone} from '@deslop/components/tokens'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {GatewayReadFailure} from '#reads'

import {artwork} from './artwork.gen.ts'
import {FailureReason, McpUsageWindow, ServerId, WatchedConnection, callable, failureMessage} from './contract.ts'
import type {ConnectionItem} from './contract.ts'

export type ServersRead = typeof ServersRead.Type
export const ServersRead = AsyncResult.Schema({error: GatewayReadFailure, success: Schema.Array(WatchedConnection)})
export type McpUsageRead = typeof McpUsageRead.Type
export const McpUsageRead = AsyncResult.Schema({error: GatewayReadFailure, success: McpUsageWindow})
export const connectionsFields = {mcpUsage: McpUsageRead, servers: ServersRead}
export const connectionsMessages = {
	McpUsage: {period: TimeFrame, result: McpUsageRead},
	Perform: {id: ServerId},
	Servers: {result: ServersRead}
}

// What stands for each server by the host it really answers on: our own app's icon at its `<app>.mp281x.xyz`, else the official logo of the service at its own host. The icons are small pixel art.
const MARKS: Readonly<Record<string, {readonly pale: boolean; readonly pixel: boolean; readonly source: string}>> = {
	'api.mobbin.com': {pale: false, pixel: false, source: artwork.mobbin},
	'app.dualos.ai': {pale: true, pixel: false, source: artwork.dual},
	'auth.mp281x.xyz': {pale: false, pixel: true, source: appMarks.auth},
	'deploy.mp281x.xyz': {pale: false, pixel: true, source: appMarks.deploy},
	'gateway.mp281x.xyz': {pale: false, pixel: true, source: appMarks.gateway},
	'opm.mp281x.xyz': {pale: false, pixel: true, source: appMarks.opm},
	'portfolio.mp281x.xyz': {pale: false, pixel: true, source: appMarks.portfolio},
	'scope.mp281x.xyz': {pale: false, pixel: true, source: appMarks.scope},
	'stash.mp281x.xyz': {pale: false, pixel: true, source: appMarks.stash},
	'trips.mp281x.xyz': {pale: false, pixel: true, source: appMarks.trips}
}

// A server's logo, or none for a server nobody has a logo for or one still unread.
export function markOf(server: Option.Option<{readonly host: string}>) {
	return Option.flatMap(server, found => Record.get(MARKS, found.host))
}

export type ServerAction = typeof ServerAction.Type
export const ServerAction = Schema.Literals(['Reconnect', 'Sign In'])

export type ServerRow = {
	// The button a server that needs him answers with: Reconnect one that connected before, else Sign In; none in a saved view.
	readonly action: Option.Option<ServerAction>
	readonly addedAt: DateTime.Utc
	// What the server's page says under its name while it answers.
	readonly host: string
	readonly id: ServerId
	readonly mark: ReturnType<typeof markOf>
	readonly name: string
	// The tools its last discovery listed, in its order.
	readonly names: readonly string[]
	// Why the server needs him, said beside it, or what the connect it started last says.
	readonly problem: Option.Option<string>
	readonly tone: Option.Option<Tone>
}

// Why a server needs him, as its read says: its authorization expired, its last failure, or it never connected.
export function reasonOf(server: Schema.Struct.Type<typeof ConnectionItem.fields>) {
	if (server.status === 'Expired') return Option.some('Authorization expired')
	if (server.status === 'Renewal unconfirmed') return Option.some(server.status)
	return pipe(
		server.error,
		Option.map(failureMessage),
		Option.orElse(() => Option.liftPredicate<string>(server.status, status => status === 'Not connected'))
	)
}

export function serverRows(
	servers: readonly WatchedConnection[],
	notes: Readonly<Record<ServerId, string>>
): readonly ServerRow[] {
	return pipe(
		servers,
		Array.sortWith((server: WatchedConnection) => {
			if (server.status === 'Expired' || server.status === 'Renewal unconfirmed' || Option.isSome(server.error)) {
				return 0
			}
			if (server.status === 'Not connected') return 1
			return 2
		}, Order.Number),
		Array.map(server => {
			const note = Record.get(notes, server.id)
			const problem = Option.orElse(note, () => reasonOf(server))
			return {
				action: Option.map(problem, () => (callable(server) ? 'Reconnect' : 'Sign In')),
				addedAt: server.addedAt,
				host: server.host,
				id: server.id,
				mark: markOf(Option.some(server)),
				name: server.name,
				names: server.names,
				problem,
				tone: Option.match(note, {
					onNone: () => {
						if (
							server.status === 'Expired' ||
							server.status === 'Renewal unconfirmed' ||
							Option.exists(server.error, FailureReason.isAnyOf(['RenewalUnconfirmed']))
						) {
							return Option.some('warning' as const)
						}
						if (Option.exists(server.error, FailureReason.isAnyOf(['AwaitingDiscovery']))) return Option.none<Tone>()
						return Option.some<Tone>(Option.isSome(server.error) ? 'error' : 'warning')
					},
					onSome: text => (text === 'Connecting…' ? Option.none<Tone>() : Option.some('error' as const))
				})
			}
		})
	)
}
