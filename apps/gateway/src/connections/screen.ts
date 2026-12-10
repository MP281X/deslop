import type {DateTime} from 'effect'
import {Array, Option, Order, Record, Schema, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {countFormat} from '@deslop/components/format'
import type {RowData} from '@deslop/components/row'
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
const MARKS: Readonly<Record<string, {readonly pale: boolean; readonly pixel: boolean; readonly source: string}>> = {
	'api.mobbin.com': {pale: false, pixel: false, source: artwork.mobbin},
	'app.dualos.ai': {pale: true, pixel: false, source: artwork.dual},
	'auth.mp281x.xyz': {pale: false, pixel: true, source: artwork.auth},
	'deploy.mp281x.xyz': {pale: false, pixel: true, source: artwork.deploy},
	'gateway.mp281x.xyz': {pale: false, pixel: true, source: artwork.gateway},
	'opm.mp281x.xyz': {pale: false, pixel: true, source: artwork.opm},
	'scope.mp281x.xyz': {pale: false, pixel: true, source: artwork.scope},
	'stash.mp281x.xyz': {pale: false, pixel: true, source: artwork.stash},
	'trips.mp281x.xyz': {pale: false, pixel: true, source: artwork.trips}
}

// A server's logo, or none for a server nobody has a logo for or one still unread.
export function markOf(server: Option.Option<{readonly host: string}>) {
	return Option.flatMap(server, found => Record.get(MARKS, found.host))
}

export type ServerRow = {
	readonly action: Option.Option<string>
	readonly addedAt: DateTime.Utc
	// What the server's page says under its name: its host.
	readonly detail: string
	// Why the last connect failed, for the server's page to say beside Retry.
	readonly failure: Option.Option<string>
	readonly id: ServerId
	readonly item: RowData<ServerId>
	readonly mark: ReturnType<typeof markOf>
	// The tools its last discovery listed, in its order.
	readonly names: readonly string[]
	// Its connection as the server's page leads with it, such as `Connected` or why it is not.
	readonly state: string
}

function lastSeenTools(server: WatchedConnection, options: {readonly available: boolean}) {
	const tools = server.tools === 1 ? '1 tool' : `${countFormat.format(server.tools)} tools`
	if (options.available) return Option.some(tools)
	if (server.tools > 0) return Option.some(`${tools} last seen`)
	return Option.none<string>()
}

export function serverRows(
	servers: readonly WatchedConnection[],
	feedback: Option.Option<{readonly failed: boolean; readonly id: ServerId; readonly text: string}>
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
			const problem: Option.Option<string> =
				server.status === 'Expired'
					? Option.some('Authorization expired')
					: pipe(
							server.error,
							Option.map(failureMessage),
							Option.orElse(() => Option.liftPredicate(server.status, status => status === 'Not connected'))
						)
			const entry = Option.filter(feedback, found => found.id === server.id)
			const note = Option.map(entry, found => found.text)
			const failed = Option.exists(entry, found => found.failed)
			const summary = pipe(
				Option.isNone(problem)
					? [Option.orElse(note, () => Option.some(server.status)), lastSeenTools(server, {available: true})]
					: [lastSeenTools(server, {available: false}), Option.some(server.host), note],
				Array.getSomes,
				Array.join(' · ')
			)
			return {
				action: Option.map(problem, () => (server.status === 'Connected' ? 'Reconnect' : 'Connect')),
				addedAt: server.addedAt,
				detail: server.host,
				failure: Option.filter(note, () => failed),
				id: server.id,
				item: {
					id: server.id,
					line: server.host,
					overline: Option.none(),
					problem: Option.map(problem, reason => ({reason, status: 'error' as const})),
					summary: Option.some(summary),
					title: server.name,
					trailing: Option.none()
				},
				mark: markOf(Option.some(server)),
				names: server.names,
				// A failed connect is the page's notice, so the line keeps the server's own state.
				state: Option.getOrElse(failed ? problem : Option.orElse(note, () => problem), () => server.status)
			}
		})
	)
}
