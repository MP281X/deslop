// The one lobby as a service: who is on which line, and the clock that drives the world.
import {gunzipSync, gzipSync} from 'node:zlib'

import {
	Array,
	Clock,
	Config,
	Context,
	Duration,
	Effect,
	FileSystem,
	Function,
	Layer,
	MutableHashMap,
	MutableRef,
	Number,
	Option,
	Predicate,
	Queue,
	Result,
	Schedule,
	Schema,
	Stream,
	pipe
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
import {Plans} from '#rules/watershed.ts'
import {HZ} from '#rules/wire.ts'

// The RPC server owns one client object for the lifetime of a socket, across streams.
export type Socket = {readonly id: number}
class Peer {
	connected = false
	nextJoin = 0
	nextRename = 0
}

type Connection = {
	readonly line: Line
	readonly peer: Peer
	readonly queue: Queue.Queue<LobbyEvent, Cause.Done>
	readonly slot: number
}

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
		MutableHashMap.set(online, payload.key, {line, peer, queue, slot: assigned})
		peer.connected = true
		return {line, queue, slot: assigned}
	})

	function connection(key: SeatKey, socket: Socket) {
		return pipe(
			online,
			MutableHashMap.get(key),
			Option.filter(one => one.peer === peerOf(socket))
		)
	}
	// Does `act` for whoever this connection has a seat for, if it still has one.
	function seated<A>(key: SeatKey, socket: Socket, act: (active: Connection) => A) {
		return Effect.sync(() => Option.map(connection(key, socket), act))
	}
	return {
		admin: Effect.fnUntraced(function* (payload: LobbyAdmin, socket: Socket, guest: CurrentGuest['Service']) {
			if (!guest.isAdmin) return yield* LobbyError.make({message: ADMIN_ONLY})
			yield* seated(payload.key, socket, active => {
				lobby.admin(active.slot, payload.action)
			})
		}),
		again: (key: SeatKey, socket: Socket) =>
			Effect.asVoid(
				seated(key, socket, active => {
					lobby.again(active.slot)
				})
			),
		input: Effect.fn('WorldLobby.input', {sampled: false})(function* (payload: LobbyInput) {
			if (
				pipe(
					online,
					MutableHashMap.get(payload.key),
					Option.exists(active => !lobby.hear(active.slot, payload.packet))
				)
			) {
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
			Effect.asVoid(
				seated(key, socket, active => {
					lobby.disconnect(active.slot, active.line, {lost: false})
				})
			),
		meet: (key: SeatKey, socket: Socket, visit: number) =>
			Effect.map(
				seated(key, socket, active => lobby.meet(active.slot, visit)),
				Option.getOrElse(Function.constant('offline' as const))
			),
		ping: Effect.sync(() => lobby.clock),
		rename: Effect.fnUntraced(function* (payload: LobbyName, socket: Socket) {
			const active = Option.getOrUndefined(connection(payload.key, socket))
			const now = yield* nowMs
			if (Predicate.isUndefined(active) || now < active.peer.nextRename) return
			active.peer.nextRename = now + 500
			lobby.rename(active.slot, payload.name)
		}),
		travel: (key: SeatKey, socket: Socket, shrine: number) =>
			Effect.map(
				seated(key, socket, active => lobby.travel(active.slot, shrine)),
				Option.getOrElse(Function.constant('offline' as const))
			)
	}
})

export class WorldLobby extends Context.Service<WorldLobby>()('@deslop/signal/lobby/server/WorldLobby', {
	make: Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem
		const plan = yield* fs.readFile(`${import.meta.dirname}/../src/bin/lagoon.bin`)
		const bytes = Uint8Array.from(gunzipSync(plan)).buffer
		const lagoon = yield* readLagoon(bytes)
		lagoon.country.map.plans = yield* Schema.decodeEffect(Schema.fromJsonString(Plans))(
			yield* fs.readFileString(`${import.meta.dirname}/plans.json`)
		)
		const lobby = yield* openWorld(() => lagoon.land)
		lobby.game.byFort = yield* Config.withDefault(Config.Boolean('SIGNAL_MOOR'), false)
		return yield* makeWorldLobby(lobby)
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
