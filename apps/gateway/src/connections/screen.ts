import type {DateTime} from 'effect'
import {Array, Number, Option, Order, Record, Schema, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {appMarks, type MarkOptions} from '@deslop/components/marks'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {GatewayReadFailure} from '#reads'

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

const MARKS_BY_APP: Readonly<Record<string, string>> = appMarks

// Our own app's icon, the one mark every surface gives a host at our app domain.
export function appMarkOf(app: string) {
	return pipe(
		MARKS_BY_APP,
		Record.get(app),
		Option.map(source => ({pixel: true, source}) satisfies MarkOptions)
	)
}

// What stands for each server by the host it really answers on: our own app's icon at its `<app>.mp281x.xyz`, else the official logo of the service at its own host. The icons are small pixel art.
const MARKS: Readonly<Record<string, MarkOptions>> = {
	'api.mobbin.com': {brand: 'mobbin'},
	'app.dualos.ai': {brand: 'dual'},
	...pipe(
		appMarks,
		Record.map(source => ({pixel: true, source})),
		Record.mapKeys(app => `${app}.mp281x.xyz`)
	)
}

// A server's logo, or none for a server nobody has a logo for or one still unread.
export function markOf(server: Option.Option<{readonly host: string}>) {
	return Option.flatMap(server, found => Record.get(MARKS, found.host))
}

export type ServerAction = typeof ServerAction.Type
export const ServerAction = Schema.Literals(['Reconnect', 'Sign in'])

export type ServerRow = {
	// The button a server that needs him answers with: Reconnect one that connected before, else Sign in; none in a saved view.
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

export const EXPIRED = 'Authorization expired'

export function serverState(server: ServerRow) {
	return Option.match(server.flag, {
		onNone: () => ({label: 'Connected', problem: server.problem, state: 'healthy' as const}),
		onSome: flag => ({label: flag.label, problem: server.problem, state: flag.state})
	})
}

// Why a server needs him, as its read says: its authorization expired, its last failure, or it never connected.
export function reasonOf(server: Schema.Struct.Type<typeof ConnectionItem.fields>) {
	if (server.status === 'Expired') return Option.some(EXPIRED)
	if (server.status === 'Renewal unconfirmed') return Option.some(server.status)
	if (server.status === 'Renewal due') return Option.some('Authorization is due to renew')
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
			const flag = Option.match(note, {
				onNone: () => {
					if (server.status === 'Expired') return Option.some(Flag.warning('Expired'))
					if (server.status === 'Renewal unconfirmed') return Option.some(Flag.warning('Unconfirmed'))
					return pipe(
						server.error,
						// A failure in the words that fit beside a name.
						Option.map(
							FailureReason.match({
								AuthorizationDeclined: () => Flag.error('Declined'),
								AwaitingDiscovery: () => Flag.progress('Checking tools…'),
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
								Option.liftPredicate(status => status === 'Renewal due'),
								Option.map(() => Flag.warning('Renewal due'))
							)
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
				onSome: text => Option.some(text === 'Connecting…' ? Flag.progress(text) : Flag.error('Failed'))
			})

			return {
				action: pipe(
					flag,
					Option.filter(found => found.state !== 'progress'),
					Option.map(() => (callable(server) ? 'Reconnect' : 'Sign in'))
				),
				addedAt: server.addedAt,
				flag,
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

// Each server's calls over a usage window, summed across its buckets.
export function callsByServer(window: McpUsageWindow): Record<ServerId, number> {
	return Record.fromIterableWith(window.report, server => [
		server.id,
		Number.sumAll(Array.map(server.series, Struct.get('calls')))
	])
}
