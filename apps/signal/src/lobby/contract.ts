// One-lobby RPC contract over @deslop/runtime binary WebSocket framing.
import {Number, Schema} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'

import {RpcMember} from '@deslop/runtime/shared/auth'

import {ENEMIES, FRIENDS, LANES} from '#rules/wire.ts'

export type SeatKey = typeof SeatKey.Type
export const SeatKey = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9-]{8,64}$/u)).pipe(
	Schema.brand('SignalSeatKey')
)

export const SlotIndex = Schema.Int.check(Schema.isBetween({maximum: Number.decrement(FRIENDS), minimum: -1}))

export class LobbyJoin extends Schema.Class<LobbyJoin, {readonly brand: unique symbol}>('signal/LobbyJoin')({
	hasBackup: Schema.Boolean,
	key: SeatKey,
	preferredSeat: SlotIndex
}) {}

const InputPacketBytes = Schema.Uint8Array.check(
	Schema.makeFilter(bytes => bytes.byteLength > 0 && bytes.byteLength <= 256, {
		expected: 'a binary input packet of 1 to 256 bytes'
	})
)

const CheckpointBytes = Schema.Uint8Array.check(
	Schema.makeFilter(bytes => bytes.byteLength > 0 && bytes.byteLength <= 24_576, {
		expected: 'a restore checkpoint of 1 to 24576 bytes'
	})
)

export class LobbyInput extends Schema.Class<LobbyInput, {readonly brand: unique symbol}>('signal/LobbyInput')({
	key: SeatKey,
	packet: InputPacketBytes
}) {}

export class LobbyRestore extends Schema.Class<LobbyRestore, {readonly brand: unique symbol}>('signal/LobbyRestore')({
	checkpoint: CheckpointBytes,
	key: SeatKey,
	seat: Schema.Int.check(Schema.isBetween({maximum: Number.decrement(FRIENDS), minimum: 0}))
}) {}

export type LobbyEvent = typeof LobbyEvent.Type
export const LobbyEvent = Schema.TaggedUnion({
	Checkpoint: {
		bytes: Schema.Uint8Array,
		clock: Schema.Int,
		enemies: Schema.Literal(ENEMIES),
		friends: Schema.Literal(FRIENDS),
		lanes: Schema.Literal(LANES),
		realign: Schema.Boolean,
		slot: Schema.Int.check(Schema.isBetween({maximum: Number.decrement(FRIENDS), minimum: 0})),
		tick: Schema.Int
	},
	Packet: {bytes: Schema.Uint8Array},
	RestoreRequest: {}
})

export class Feeling extends Schema.Class<Feeling, {readonly brand: unique symbol}>('signal/Feeling')({
	fps: Schema.Finite,
	height: Schema.Finite,
	late: Schema.Finite,
	middle: Schema.Finite,
	opened: Schema.Finite,
	people: Schema.Finite,
	ratio: Schema.Finite,
	script: Schema.Finite,
	slowest: Schema.Finite,
	width: Schema.Finite
}) {}

const TimingRow = Schema.Tuple([
	Schema.String,
	Schema.Int,
	Schema.Int,
	Schema.Int,
	Schema.Int,
	Schema.Int,
	Schema.Int,
	Schema.Int
])

export class StartRecord extends Schema.Class<StartRecord, {readonly brand: unique symbol}>('signal/StartRecord')({
	bytes: Schema.Array(Schema.Tuple([Schema.Int, Schema.Int])),
	files: Schema.Array(TimingRow),
	first: Schema.Int,
	gpu: Schema.Int,
	kept: Schema.Boolean,
	load: Schema.Int,
	marks: Schema.Array(Schema.Tuple([Schema.String, Schema.Int])),
	parts: Schema.Record(Schema.String, Schema.Tuple([Schema.Int, Schema.Int])),
	ready: Schema.Int,
	run: Schema.Int,
	runs: Schema.Int
}) {}

export class LobbyError extends Schema.TaggedError<LobbyError, {readonly brand: unique symbol}>()('LobbyError', {
	message: Schema.String
}) {}

export const LobbyRpcs = RpcGroup.make(
	Rpc.make('lobby.feel', {payload: {feeling: Feeling}}).middleware(RpcMember),
	Rpc.make('lobby.input', {error: LobbyError, payload: LobbyInput}).middleware(RpcMember),
	Rpc.make('lobby.join', {error: LobbyError, payload: LobbyJoin, stream: true, success: LobbyEvent}).middleware(
		RpcMember
	),
	Rpc.make('lobby.ping', {success: Schema.Int}).middleware(RpcMember),
	Rpc.make('lobby.restore', {error: LobbyError, payload: LobbyRestore}).middleware(RpcMember),
	Rpc.make('lobby.start', {payload: {record: StartRecord}}).middleware(RpcMember)
)
