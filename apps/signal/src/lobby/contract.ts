// One-lobby RPC contract over @deslop/runtime binary WebSocket framing.
import {Number, Schema} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'

import {RpcGuest} from '@deslop/runtime/shared/auth'

import {BossHalf} from '#rules/encounter.ts'
import {EnemyName} from '#rules/kinds.ts'
import {Manner} from '#rules/mind.ts'
import {SkyKind} from '#rules/weather.ts'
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

export type AdminAction = typeof AdminAction.Type
export const AdminAction = Schema.TaggedUnion({
	Clear: {},
	NoDeath: {on: Schema.Boolean},
	Spawn: {kind: EnemyName},
	Stance: {manner: Manner},
	Teleport: {place: Schema.Int},
	// A boss that is there: from the start again, or into its second half.
	Turn: {half: BossHalf, kind: EnemyName},
	Weather: {field: SkyKind, value: Schema.Finite.check(Schema.isBetween({maximum: 1, minimum: 0}))}
})

export class LobbyAdmin extends Schema.Class<LobbyAdmin, {readonly brand: unique symbol}>('signal/LobbyAdmin')({
	action: AdminAction,
	key: SeatKey
}) {}

// Public identity of this stay only, never the private key that reclaims a seat.
export class LobbyVisitor extends Schema.Class<LobbyVisitor, {readonly brand: unique symbol}>('signal/LobbyVisitor')({
	name: NameText,
	slot: Schema.Int.check(Schema.isBetween({maximum: Number.decrement(FRIENDS), minimum: 0})),
	visit: Schema.Int
}) {}
export type Arrival = typeof Arrival.Type
export const Arrival = Schema.Literals(['arrived', 'gone', 'blocked', 'offline'])

export class AtlasPin extends Schema.Class<AtlasPin, {readonly brand: unique symbol}>('signal/AtlasPin')({
	colour: Schema.Int,
	slot: Schema.Int,
	visit: Schema.Int,
	x: Schema.Finite,
	z: Schema.Finite
}) {}
export type LobbyEvent = typeof LobbyEvent.Type
export const LobbyEvent = Schema.TaggedUnion({
	Atlas: {pins: Schema.Array(AtlasPin)},
	Checkpoint: {
		admin: Schema.Boolean,
		bytes: Schema.Uint8Array,
		clock: Schema.Int,
		seals: Schema.Array(Schema.Int),
		slot: Schema.Int.check(Schema.isBetween({maximum: Number.decrement(FRIENDS), minimum: 0}))
	},
	Departure: {lost: Schema.Boolean, slot: Schema.Int},
	Names: {names: Schema.Array(LobbyVisitor)},
	Packet: {bytes: Schema.Uint8Array, clock: Schema.Int, heard: Schema.Int},
	Seals: {seals: Schema.Array(Schema.Int)}
})

export const WORLD_FULL = 'World is full'
export const ADMIN_ONLY = 'Admin only'

export class LobbyError extends Schema.TaggedError<LobbyError, {readonly brand: unique symbol}>()('LobbyError', {
	message: Schema.String
}) {}

export const LobbyRpcs = RpcGroup.make(
	Rpc.make('lobby.admin', {error: LobbyError, payload: LobbyAdmin}).middleware(RpcGuest),
	Rpc.make('lobby.again', {payload: {key: SeatKey}}).middleware(RpcGuest),
	Rpc.make('lobby.input', {error: LobbyError, payload: LobbyInput}).middleware(RpcGuest),
	Rpc.make('lobby.join', {error: LobbyError, payload: LobbyJoin, stream: true, success: LobbyEvent}).middleware(
		RpcGuest
	),
	Rpc.make('lobby.leave', {payload: {key: SeatKey}}).middleware(RpcGuest),
	Rpc.make('lobby.meet', {payload: {key: SeatKey, visit: Schema.Int}, success: Arrival}).middleware(RpcGuest),
	Rpc.make('lobby.name', {payload: LobbyName}).middleware(RpcGuest),
	Rpc.make('lobby.ping', {success: Schema.Int}).middleware(RpcGuest),
	Rpc.make('lobby.travel', {payload: {key: SeatKey, shrine: Schema.Int}, success: Arrival}).middleware(RpcGuest)
)
