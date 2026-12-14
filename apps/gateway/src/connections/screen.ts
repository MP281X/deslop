import type {DateTime} from 'effect'
import {Array, Option, Order, Record, Schema, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {appMarks} from '@deslop/components/marks'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {GatewayReadFailure} from '#reads'

import {artwork} from './artwork.gen.ts'
import {FailureReason, McpUsageWindow, ServerId, WatchedConnection, callable, failureMessage} from './contract.ts'
import type {ConnectionItem} from './contract.ts'

import {Flag} from '#gateway/shared.ts'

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
	// Why the server needs him, in a word or two beside its name.
	readonly flag: Option.Option<Flag>
	// What the server's page says under its name while it answers.
	readonly host: string
	readonly id: ServerId
	readonly mark: ReturnType<typeof markOf>
	readonly name: string
	// The tools its last discovery listed, in its order.
	readonly names: readonly string[]
	// Why the server needs him, said beside it, or what the connect it started last says.
	readonly problem: Option.Option<string>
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
				flag: Option.match(note, {
					onNone: () => {
						if (server.status === 'Expired') return Option.some(Flag.warning('Expired'))
						if (server.status === 'Renewal unconfirmed') return Option.some(Flag.warning('Unconfirmed'))
						return pipe(
							server.error,
							// A failure in the words that fit beside a name.
							Option.map(
								FailureReason.match({
									AuthorizationDeclined: () => Flag.error('Declined'),
									AwaitingDiscovery: () => Flag.quiet('Checking tools…'),
									HttpStatus: value => Flag.error(`HTTP ${value.code}`),
									InvalidCallback: () => Flag.error('Sign-in mismatch'),
									InvalidResponse: () => Flag.error('Invalid response'),
									Refused: () => Flag.error('Refused'),
									RenewalUnconfirmed: () => Flag.warning('Unconfirmed'),
									Timeout: () => Flag.error('Timed out'),
									Unauthorized: () => Flag.error('Unauthorized'),
									Unavailable: () => Flag.error('Unavailable'),
									Unknown: () => Flag.error('Failed')
								})
							),
							Option.orElse(() =>
								pipe(
									server.status,
									Option.liftPredicate(status => status === 'Not connected'),
									Option.map(() => Flag.warning('Not connected'))
								)
							)
						)
					},
					onSome: text => Option.some(text === 'Connecting…' ? Flag.quiet(text) : Flag.error(text))
				}),
				host: server.host,
				id: server.id,
				mark: markOf(Option.some(server)),
				name: server.name,
				names: server.names,
				problem
			}
		})
	)
}
