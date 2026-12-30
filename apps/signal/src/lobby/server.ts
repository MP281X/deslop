// One-lobby Effect server service (replaces multi-room Hall and Bun prototype server).
import {gunzipSync, gzipSync} from 'node:zlib'

import {
	Array,
	Clock,
	Context,
	Duration,
	Effect,
	FileSystem,
	Layer,
	MutableHashMap,
	MutableRef,
	Number,
	Option,
	Predicate,
	Queue,
	Result,
	Schedule,
	Stream
} from 'effect'
import type {Cause} from 'effect'

import type {CurrentGuest} from '@deslop/runtime/shared/auth'

import {openWorld} from './checkpoint.ts'
import {ADMIN_ONLY, AtlasPin, LobbyError, LobbyEvent, WORLD_FULL} from './contract.ts'
import type {LobbyAdmin, LobbyInput, LobbyJoin, LobbyName, SeatKey} from './contract.ts'
import {makePlaces} from './places.ts'
import type {Lobby, Line} from './room.ts'

import {readLagoon} from '#rules/lagoon.ts'
import {forRange} from '#rules/math.ts'
import {HZ} from '#rules/wire.ts'

// The RPC server owns one client object for the lifetime of a socket, across streams.
export type Socket = {readonly id: number}
class Peer {
	connected = false
	nextJoin = 0
	nextRename = 0
}

type Connection = {readonly peer: Peer; readonly queue: Queue.Queue<LobbyEvent, Cause.Done>; readonly slot: number}

function chart(lobby: Lobby, online: MutableHashMap.MutableHashMap<SeatKey, Connection>) {
	// A distant cloak needs a position, not the fight beyond the sight horizon.
	if (MutableHashMap.size(online) < 2) return
	const pins = Array.filterMap(MutableHashMap.values(online), link => {
		const slot: number = link.slot
		const at = lobby.game.v[slot]
		const seat = lobby.seats[slot]
		return at?.on === true && Predicate.isNotUndefined(seat)
			? Result.succeed(
					AtlasPin.make({colour: lobby.game.friends[slot]?.colour ?? -1, slot, visit: seat.visit, x: at.x, z: at.z})
				)
			: Result.failVoid
	})
	const notice = LobbyEvent.cases.Atlas.make({pins})
	for (const link of MutableHashMap.values(online)) Queue.offerUnsafe(link.queue, notice)
}
const nowMs = Effect.map(Clock.monotonicTimeNanos, nanos => Duration.toMillis(Duration.nanos(nanos)))

export const makeWorldLobby = Effect.fnUntraced(function* (lobby: Lobby) {
	const originMsRef = MutableRef.make((yield* nowMs) - (lobby.clock * 1000) / HZ)
	const online = MutableHashMap.empty<SeatKey, Connection>()
	const peers = new WeakMap<Socket, Peer>()
	function peerOf(socket: Socket) {
		const known = peers.get(socket)
		if (Predicate.isNotUndefined(known)) return known
		const peer = new Peer()
		peers.set(socket, peer)
		return peer
	}

	// oxlint-disable-next-line repository/every-so-often -- 120 Hz simulation clock pulse runs every 4 ms without per-tick span overhead.
	yield* Effect.gen(function* () {
		if (MutableHashMap.size(online) === 0) return
		const now = yield* nowMs
		const targetClock = Math.floor(((now - originMsRef.current) * HZ) / 1000)
		forRange(0, 12, () => {
			if (lobby.clock >= targetClock) return
			lobby.pulse()
			if (lobby.clock % (HZ / 4) === 0) chart(lobby, online)
		})
	}).pipe(Effect.repeat(Schedule.spaced('4 millis')), Effect.forkScoped)

	const places = makePlaces(lobby)

	const enter = Effect.fnUntraced(function* (payload: LobbyJoin, socket: Socket, guest: CurrentGuest['Service']) {
		const queue = yield* Queue.sliding<LobbyEvent, Cause.Done>(1024)
		const now = yield* nowMs
		const peer = peerOf(socket)
		if (peer.connected || now < peer.nextJoin) {
			return yield* LobbyError.make({message: 'Already joined on this connection'})
		}
		peer.nextJoin = now + 1000
		if (MutableHashMap.size(online) === 0) {
			const asleep = Number.max(0, Math.floor(((now - originMsRef.current) * HZ) / 1000) - lobby.clock)
			lobby.wake(asleep)
			originMsRef.current += (asleep * 1000) / HZ
		}
		const place = {slot: -1}
		const line: Line = {
			departed(slot, how) {
				Queue.offerUnsafe(queue, LobbyEvent.cases.Departure.make({lost: how.lost, slot}))
			},
			end() {
				MutableHashMap.remove(online, payload.key)
				peer.connected = false
				Queue.endUnsafe(queue)
			},
			names(entries) {
				Queue.offerUnsafe(queue, LobbyEvent.cases.Names.make({names: Array.fromIterable(entries)}))
			},
			seals(keys) {
				Queue.offerUnsafe(queue, LobbyEvent.cases.Seals.make({seals: Array.fromIterable(keys)}))
			},
			seed(state) {
				const bytes = Uint8Array.from(gzipSync(new Uint8Array(state.buffer, state.byteOffset, state.byteLength)))
				Queue.offerUnsafe(
					queue,
					LobbyEvent.cases.Checkpoint.make({
						admin: guest.isAdmin,
						bytes,
						clock: lobby.clock,
						seals: Array.fromIterable(lobby.game.seals()),
						slot: place.slot
					})
				)
			},
			send(bytes) {
				Queue.offerUnsafe(
					queue,
					LobbyEvent.cases.Packet.make({bytes, clock: lobby.clock, heard: lobby.seats[place.slot]?.commands.heard ?? 0})
				)
			}
		}
		if (!places.mayEnter(payload.key, guest)) return yield* LobbyError.make({message: WORLD_FULL})
		const assigned = Option.getOrUndefined(lobby.connect(payload.key, line, payload.name))
		if (Predicate.isUndefined(assigned)) return yield* LobbyError.make({message: WORLD_FULL})
		place.slot = assigned
		places.hold(assigned, guest)
		MutableHashMap.set(online, payload.key, {peer, queue, slot: assigned})
		peer.connected = true
		return {line, queue, slot: assigned}
	})

	function connection(key: SeatKey, socket: Socket) {
		const active = Option.getOrUndefined(MutableHashMap.get(online, key))
		return active?.peer === peerOf(socket) ? active : undefined
	}
	return {
		admin: Effect.fnUntraced(function* (payload: LobbyAdmin, socket: Socket, guest: CurrentGuest['Service']) {
			if (!guest.isAdmin) return yield* LobbyError.make({message: ADMIN_ONLY})
			const active = connection(payload.key, socket)
			if (Predicate.isNotUndefined(active)) lobby.admin(active.slot, payload.action)
		}),
		again: (key: SeatKey, socket: Socket) =>
			Effect.sync(() => {
				const active = connection(key, socket)
				if (Predicate.isNotUndefined(active)) lobby.again(active.slot)
			}),
		input: Effect.fn('WorldLobby.input', {sampled: false})(function* (payload: LobbyInput) {
			const active = Option.getOrUndefined(MutableHashMap.get(online, payload.key))
			if (Predicate.isNotUndefined(active) && !lobby.hear(active.slot, payload.packet)) {
				return yield* LobbyError.make({message: 'Invalid input frame'})
			}
		}),
		join: (payload: LobbyJoin, socket: Socket, guest: CurrentGuest['Service']) =>
			Effect.acquireRelease(enter(payload, socket, guest), session =>
				Effect.sync(() => {
					lobby.disconnect(session.slot, session.line, {lost: true})
				})
			).pipe(
				Effect.map(session => Stream.fromQueue(session.queue)),
				Stream.unwrap
			),
		leave: (key: SeatKey, socket: Socket) =>
			Effect.sync(() => {
				const active = connection(key, socket)
				if (Predicate.isNotUndefined(active)) {
					Option.map(lobby.seats[active.slot]?.line ?? Option.none(), line =>
						lobby.disconnect(active.slot, line, {lost: false})
					)
				}
			}),
		meet: (key: SeatKey, socket: Socket, visit: number) =>
			Effect.sync(() => {
				const active = connection(key, socket)
				return Predicate.isNotUndefined(active) ? lobby.meet(active.slot, visit) : 'offline'
			}),
		ping: Effect.sync(() => lobby.clock),
		rename: Effect.fnUntraced(function* (payload: LobbyName, socket: Socket) {
			const active = connection(payload.key, socket)

			const now = yield* nowMs
			if (Predicate.isUndefined(active) || now < active.peer.nextRename) return
			active.peer.nextRename = now + 500
			lobby.rename(active.slot, payload.name)
		}),
		travel: (key: SeatKey, socket: Socket, shrine: number) =>
			Effect.sync(() => {
				const active = connection(key, socket)
				return Predicate.isNotUndefined(active) ? lobby.travel(active.slot, shrine) : 'offline'
			})
	}
})

export class WorldLobby extends Context.Service<WorldLobby>()('@deslop/signal/lobby/server/WorldLobby', {
	make: Effect.gen(function* () {
		const plan = yield* (yield* FileSystem.FileSystem).readFile(`${import.meta.dirname}/../bin/lagoon.bin`)
		const bytes = Uint8Array.from(gunzipSync(plan)).buffer
		const lagoon = yield* readLagoon(bytes)
		return yield* makeWorldLobby(yield* openWorld(() => lagoon.land))
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
