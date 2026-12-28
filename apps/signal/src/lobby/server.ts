// One-lobby Effect server service (replaces multi-room Hall and Bun prototype server).
import {gunzipSync, gzipSync} from 'node:zlib'

import {
	Clock,
	Context,
	Duration,
	Effect,
	FileSystem,
	Layer,
	MutableHashMap,
	MutableHashSet,
	MutableRef,
	Number,
	Option,
	Predicate,
	Queue,
	Schedule,
	Stream,
	pipe
} from 'effect'
import type {Cause} from 'effect'

import {openWorld} from './checkpoint.ts'
import {LobbyError, LobbyEvent} from './contract.ts'
import type {Feeling, LobbyInput, LobbyJoin, SeatKey, StartRecord} from './contract.ts'
import type {Lobby, Line} from './room.ts'

import {City} from '#rules/city.ts'
import {forRange} from '#rules/math.ts'
import {HZ} from '#rules/wire.ts'

type Connection = {
	readonly key: string
	readonly line: Line
	readonly queue: Queue.Queue<LobbyEvent, Cause.Done>
	readonly slot: number
}

const nowMs = Effect.map(Clock.monotonicTimeNanos, nanos => Duration.toMillis(Duration.nanos(nanos)))

export const makeWorldLobby = Effect.fnUntraced(function* (lobby: Lobby) {
	const originMsRef = MutableRef.make((yield* nowMs) - (lobby.clock * 1000) / HZ)
	const online = MutableHashMap.empty<SeatKey, Connection>()
	const connected = MutableHashSet.empty<number>()

	// oxlint-disable-next-line repository/every-so-often -- 120 Hz simulation clock pulse runs every 4 ms without per-tick span overhead.
	yield* Effect.gen(function* () {
		if (MutableHashMap.size(online) === 0) return
		const now = yield* nowMs
		const targetClock = Math.floor(((now - originMsRef.current) * HZ) / 1000)
		forRange(0, 12, () => {
			if (lobby.clock >= targetClock) return
			lobby.pulse()
		})
	}).pipe(Effect.repeat(Schedule.spaced('4 millis')), Effect.forkScoped)

	const enter = Effect.fnUntraced(function* (payload: LobbyJoin, socket: number) {
		const queue = yield* Queue.sliding<LobbyEvent, Cause.Done>(64)
		const now = yield* nowMs
		if (MutableHashSet.has(connected, socket)) {
			return yield* LobbyError.make({message: 'Already playing on this connection'})
		}
		if (MutableHashMap.size(online) === 0) {
			const elapsed = Math.floor(((now - originMsRef.current) * HZ) / 1000)
			lobby.wake(Number.max(0, elapsed - lobby.clock))
		}
		pipe(
			online,
			MutableHashMap.get(payload.key),
			Option.map(before => {
				lobby.disconnect(before.slot, before.line)
				Queue.endUnsafe(before.queue)
				MutableHashMap.remove(online, payload.key)
			})
		)
		const place = {slot: -1}
		const line: Line = {
			seed(state) {
				const bytes = Uint8Array.from(gzipSync(new Uint8Array(state.buffer, state.byteOffset, state.byteLength)))
				Queue.offerUnsafe(queue, LobbyEvent.cases.Checkpoint.make({bytes, clock: lobby.clock, slot: place.slot}))
			},
			send(bytes) {
				Queue.offerUnsafe(queue, LobbyEvent.cases.Packet.make({bytes}))
			}
		}
		const assigned = Option.getOrUndefined(lobby.connect(payload.key, line))
		if (Predicate.isUndefined(assigned)) return yield* LobbyError.make({message: 'World is full'})
		place.slot = assigned
		MutableHashMap.set(online, payload.key, {key: payload.key, line, queue, slot: assigned})
		if (MutableHashMap.size(online) === 1) {
			originMsRef.current = now - (lobby.clock * 1000) / HZ
		}
		MutableHashSet.add(connected, socket)
		return {key: payload.key, queue}
	})

	return {
		again: (key: SeatKey) =>
			Effect.sync(() => {
				pipe(
					online,
					MutableHashMap.get(key),
					Option.map(connection => {
						lobby.again(connection.slot)
					})
				)
			}),
		feel: Effect.fn('WorldLobby.feel')(function* (feeling: Feeling) {
			yield* Effect.logInfo('A device played for ten seconds', feeling)
		}),
		input: Effect.fn('WorldLobby.input', {sampled: false})(function* (payload: LobbyInput) {
			const active = Option.getOrUndefined(MutableHashMap.get(online, payload.key))
			if (Predicate.isNotUndefined(active) && !lobby.hear(active.slot, payload.packet)) {
				return yield* LobbyError.make({message: 'Invalid input frame'})
			}
		}),
		join: (payload: LobbyJoin, socket: number) =>
			Effect.acquireRelease(enter(payload, socket), session =>
				Effect.sync(() => {
					MutableHashSet.remove(connected, socket)
					const current = Option.getOrUndefined(MutableHashMap.get(online, session.key))
					if (current?.queue === session.queue) {
						lobby.disconnect(current.slot, current.line)
						MutableHashMap.remove(online, session.key)
					}
					Queue.endUnsafe(session.queue)
				})
			).pipe(
				Effect.map(session => Stream.fromQueue(session.queue)),
				Stream.unwrap
			),
		ping: Effect.sync(() => lobby.clock),
		start: Effect.fn('WorldLobby.start')(function* (record: StartRecord) {
			yield* Effect.logInfo('A device started the game', record)
		})
	}
})

export class WorldLobby extends Context.Service<WorldLobby>()('@deslop/signal/lobby/server/WorldLobby', {
	make: Effect.gen(function* () {
		const plan = yield* (yield* FileSystem.FileSystem).readFile(`${import.meta.dirname}/../bin/lisbon.bin`)
		const bytes = Uint8Array.from(gunzipSync(plan)).buffer
		return yield* makeWorldLobby(yield* openWorld(() => new City(bytes)))
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
