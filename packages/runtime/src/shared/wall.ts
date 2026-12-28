import {Option, Schema, Stream} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Route} from 'effect/ui'

import {WallRange} from '@deslop/components/range'
import {TileActionId, TileId, Wall} from '@deslop/components/wall'

import {RpcAdmin, RpcUser} from './auth.ts'
import {LocalCause} from './cause.ts'

// The contract of an app whose whole screen is a wall of tiles: its server describes the wall, and `client/wall.ts` is every surface's side of it.

export class WallError extends Schema.TaggedError<WallError, {readonly brand: unique symbol}>()('WallError', {
	// Neither RPC nor MCP encodes the diagnostic.
	cause: LocalCause,
	message: Schema.String
}) {}

const group = RpcGroup.make(
	// The wall as it changes, over a range where its page has one to choose.
	Rpc.make('wall.watch', {
		error: WallError,
		payload: {range: Schema.OptionFromOptionalKey(WallRange)},
		stream: true,
		success: Wall
	}),
	// Does what an opened tile offers, with what was pasted when it takes a paste: maybe a key, so no log or trace shows it.
	Rpc.make('wall.act', {
		error: WallError,
		payload: {
			action: TileActionId,
			pasted: Schema.OptionFromOptionalKey(Schema.RedactedFromValue(Schema.String)),
			tile: TileId
		}
	})
)

// An app says with the one it serves whose wall it is: the admin's alone, or each user's own.
export const WallRpcs = {admin: group.middleware(RpcAdmin), user: group.middleware(RpcUser)}

// What `wall.watch` answers: a wall each time it changes, its squares only from where they did, `message` said where it cannot be read.
export function watchWall<E, R>(walls: Stream.Stream<Wall, E, R>, message: string) {
	return walls.pipe(
		Stream.changesWith(Schema.toEquivalence(Wall)),
		Stream.mapAccum(Option.none<Wall>, (sent, wall) => [Option.some(wall), [Wall.since(sent, wall)]]),
		Stream.mapError(cause => WallError.make({cause: Option.some(cause), message})),
		Stream.withSpan('Health.watch', {attributes: {'rpc.stream': true}})
	)
}

const search = {
	// Why the sign-in that came back here failed.
	error: Schema.OptionFromOptionalKey(Schema.String),
	range: Schema.OptionFromOptionalKey(WallRange),
	// The one kind of tile the page shows, such as Stash's saves of one tag.
	tag: Schema.OptionFromOptionalKey(Schema.String),
	tile: Schema.OptionFromOptionalKey(TileId)
}

export type WallRoute = typeof WallRoute.Type
export const WallRoute = Route.union({Home: Route.make('/', {search}), NotFound: Route.make('/*', {search})})
