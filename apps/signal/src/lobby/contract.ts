// One-lobby RPC contract over @deslop/runtime binary WebSocket framing.
import {Number, Schema} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'

import {RpcGuest} from '@deslop/runtime/shared/auth'

import {FRIENDS} from '#rules/wire.ts'

export type SeatKey = typeof SeatKey.Type
export const SeatKey = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9-]{8,64}$/u)).pipe(
	Schema.brand('SignalSeatKey')
)

const NameText = Schema.String.check(Schema.isMaxLength(32))

export class LobbyJoin extends Schema.Class<LobbyJoin, {readonly brand: unique symbol}>('signal/LobbyJoin')({
	key: SeatKey,
	name: NameText
}) {}

export class LobbyName extends Schema.Class<LobbyName, {readonly brand: unique symbol}>('signal/LobbyName')({
	key: SeatKey,
	name: NameText
}) {}

const InputPacketBytes = Schema.Uint8Array.check(
	Schema.makeFilter(bytes => bytes.byteLength > 0 && bytes.byteLength <= 256, {
		expected: 'a binary input packet of 1 to 256 bytes'
	})
)

export class LobbyInput extends Schema.Class<LobbyInput, {readonly brand: unique symbol}>('signal/LobbyInput')({
	key: SeatKey,
	packet: InputPacketBytes
}) {}

export type LobbyEvent = typeof LobbyEvent.Type
export const LobbyEvent = Schema.TaggedUnion({
	Checkpoint: {
		bytes: Schema.Uint8Array,
		clock: Schema.Int,
		slot: Schema.Int.check(Schema.isBetween({maximum: Number.decrement(FRIENDS), minimum: 0}))
	},
	Departure: {lost: Schema.Boolean, slot: Schema.Int},
	Names: {
		names: Schema.Array(
			Schema.Struct({
				name: NameText,
				slot: Schema.Int.check(Schema.isBetween({maximum: Number.decrement(FRIENDS), minimum: 0}))
			})
		)
	},
	Packet: {bytes: Schema.Uint8Array, clock: Schema.Int, heard: Schema.Int}
})

export const WORLD_FULL = 'World is full'

export class LobbyError extends Schema.TaggedError<LobbyError, {readonly brand: unique symbol}>()('LobbyError', {
	message: Schema.String
}) {}

export const LobbyRpcs = RpcGroup.make(
	Rpc.make('lobby.again', {payload: {key: SeatKey}}).middleware(RpcGuest),
	Rpc.make('lobby.input', {error: LobbyError, payload: LobbyInput}).middleware(RpcGuest),
	Rpc.make('lobby.join', {error: LobbyError, payload: LobbyJoin, stream: true, success: LobbyEvent}).middleware(
		RpcGuest
	),
	Rpc.make('lobby.leave', {payload: {key: SeatKey}}).middleware(RpcGuest),
	Rpc.make('lobby.name', {payload: LobbyName}).middleware(RpcGuest),
	Rpc.make('lobby.ping', {success: Schema.Int}).middleware(RpcGuest)
)
