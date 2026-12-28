// One-lobby Effect server service (replaces multi-room Hall and Bun prototype server).
import {gunzipSync, gzipSync} from 'node:zlib'

import {
	Array,
	Clock,
	Context,
	Duration,
	Effect,
	FileSystem,
	Function,
	Layer,
	MutableHashMap,
	MutableRef,
	Option,
	Predicate,
	Queue,
	Schedule,
	Stream,
	Struct,
	pipe
} from 'effect'
import type {Cause} from 'effect'

import {LobbyError, LobbyEvent} from './contract.ts'
import type {Feeling, LobbyInput, LobbyJoin, LobbyRestore, StartRecord} from './contract.ts'
import {Lobby} from './room.ts'
import type {Line} from './room.ts'

import {City} from '#rules/city.ts'
import {Game} from '#rules/game.ts'
import type {Land} from '#rules/land.ts'
import {clamp, forRange, isFiniteNumber} from '#rules/math.ts'
import {HZ} from '#rules/wire.ts'

// A returning client must answer RestoreRequest within 5 s so a stalled browser cannot block others.
const RESTORE_TIMEOUT_MS = 5000
// Wire packets encode ticks as uint32, so restored checkpoints must stay within uint32 range.
const MAX_WIRE_TICK = 0xff_ff_ff_ff

type Connection = {
	readonly key: string
	readonly line: Line
	readonly queue: Queue.Queue<LobbyEvent, Cause.Done>
	readonly slot: number
}

const nowMs = Effect.map(Clock.monotonicTimeNanos, nanos => Duration.toMillis(Duration.nanos(nanos)))

type PendingRestore = {
	readonly deadline: number
	readonly key: string
	readonly queue: Queue.Queue<LobbyEvent, Cause.Done>
	readonly seat: number
}

function beginWorldStart(options: {
	readonly abandonPending: () => void
	readonly now: number
	readonly payload: LobbyJoin
	readonly pendingRef: MutableRef.MutableRef<Option.Option<PendingRestore>>
	readonly queue: Queue.Queue<LobbyEvent, Cause.Done>
	readonly startedRef: MutableRef.MutableRef<boolean>
	readonly world: Game
}) {
	const pending = Option.getOrUndefined(options.pendingRef.current)
	if (Predicate.isNotUndefined(pending)) {
		if (options.now < pending.deadline) return 'busy' as const
		options.abandonPending()
		return 'ready' as const
	}
	if (options.payload.hasBackup && options.payload.preferredSeat >= 0) {
		MutableRef.set(
			options.pendingRef,
			Option.some({
				deadline: options.now + RESTORE_TIMEOUT_MS,
				key: options.payload.key,
				queue: options.queue,
				seat: options.payload.preferredSeat
			})
		)
		Queue.offerUnsafe(options.queue, LobbyEvent.cases.RestoreRequest.make({}))
		return 'restoring' as const
	}
	options.world.start(0)
	MutableRef.set(options.startedRef, true)
	return 'ready' as const
}

export const makeWorldLobby = Effect.fnUntraced(function* (land: () => Land) {
	// Each game has its own land: what moves on it moves with the steps of that game.
	const world = new Game(land())
	const part = new Game(land())
	const lobbyRef = MutableRef.make(new Lobby(world, part))
	const startedRef = MutableRef.make(false)
	const originMsRef = MutableRef.make(yield* nowMs)
	const pendingRef = MutableRef.make<Option.Option<PendingRestore>>(Option.none())
	const online = MutableHashMap.empty<string, Connection>()

	function abandonPending() {
		Option.map(pendingRef.current, pending => {
			Queue.endUnsafe(pending.queue)
		})
		pendingRef.current = Option.none()
		if (!startedRef.current) {
			world.start(0)
			startedRef.current = true
		}
	}

	function seatJoin(key: string, queue: Queue.Queue<LobbyEvent, Cause.Done>, preferred: number, now: number) {
		pipe(
			online,
			MutableHashMap.get(key),
			Option.map(before => {
				lobbyRef.current.disconnect(before.slot, before.line)
				Queue.endUnsafe(before.queue)
				MutableHashMap.remove(online, key)
			})
		)
		const place = {slot: -1}
		const line: Line = {
			seed(state) {
				const bytes = Uint8Array.from(gzipSync(new Uint8Array(state.buffer, state.byteOffset, state.byteLength)))
				Queue.offerUnsafe(
					queue,
					LobbyEvent.cases.Checkpoint.make({bytes, clock: lobbyRef.current.clock, slot: place.slot})
				)
			},
			send(bytes) {
				Queue.offerUnsafe(queue, LobbyEvent.cases.Packet.make({bytes}))
			}
		}
		return Option.map(lobbyRef.current.connect(key, line, preferred), slot => {
			place.slot = slot
			const connection: Connection = {key, line, queue, slot}
			MutableHashMap.set(online, key, connection)
			if (MutableHashMap.size(online) === 1) {
				originMsRef.current = now - (lobbyRef.current.clock * 1000) / HZ
			}
			return connection
		})
	}

	// oxlint-disable-next-line repository/every-so-often -- 120 Hz simulation clock pulse runs every 4 ms without per-tick span overhead.
	yield* Effect.gen(function* () {
		if (MutableHashMap.size(online) === 0) return
		const now = yield* nowMs
		const targetClock = Math.floor(((now - originMsRef.current) * HZ) / 1000)
		forRange(0, 12, () => {
			if (lobbyRef.current.clock >= targetClock) return
			lobbyRef.current.pulse()
		})
	}).pipe(Effect.repeat(Schedule.spaced('4 millis')), Effect.forkScoped)

	const enter = Effect.fnUntraced(function* (payload: LobbyJoin) {
		const queue = yield* Queue.sliding<LobbyEvent, Cause.Done>(64)
		const now = yield* nowMs
		if (!startedRef.current) {
			const status = beginWorldStart({abandonPending, now, payload, pendingRef, queue, startedRef, world})
			if (status === 'busy') return yield* LobbyError.make({message: 'World is restoring from another friend'})
			if (status === 'restoring') return {key: payload.key, queue}
		}
		const reserved = payload.preferredSeat >= 0 ? lobbyRef.current.seats[payload.preferredSeat] : undefined
		if (Predicate.isNotUndefined(reserved) && reserved.key === `reserved:${payload.preferredSeat}`) {
			reserved.key = payload.key
		}
		if (Option.isNone(seatJoin(payload.key, queue, payload.preferredSeat, now))) {
			return yield* LobbyError.make({message: 'World is full'})
		}
		return {key: payload.key, queue}
	})

	return {
		again: (key: string) =>
			Effect.sync(() => {
				pipe(
					online,
					MutableHashMap.get(key),
					Option.map(connection => {
						lobbyRef.current.again(connection.slot)
					})
				)
			}),
		feel: Effect.fn('WorldLobby.feel')(function* (feeling: Feeling) {
			yield* Effect.logInfo('A device played for ten seconds', feeling)
		}),
		input: Effect.fn('WorldLobby.input', {sampled: false})(function* (payload: LobbyInput) {
			const active = MutableHashMap.get(online, payload.key)
			if (Option.isNone(active)) return
			if (
				!Option.match(active, {
					onNone: Function.constTrue,
					onSome: connection => lobbyRef.current.hear(connection.slot, payload.packet)
				})
			) {
				return yield* LobbyError.make({message: 'Invalid input frame'})
			}
		}),
		join: (payload: LobbyJoin) =>
			Effect.acquireRelease(enter(payload), session =>
				Effect.sync(() => {
					const pending = Option.getOrUndefined(pendingRef.current)
					if (pending?.queue === session.queue) pendingRef.current = Option.none()
					const current = Option.getOrUndefined(MutableHashMap.get(online, session.key))
					if (current?.queue === session.queue) {
						lobbyRef.current.disconnect(current.slot, current.line)
						MutableHashMap.remove(online, session.key)
					}
					Queue.endUnsafe(session.queue)
				})
			).pipe(
				Effect.map(session => Stream.fromQueue(session.queue)),
				Stream.unwrap
			),
		ping: Effect.sync(() => lobbyRef.current.clock),
		restore: Effect.fn('WorldLobby.restore')(function* (payload: LobbyRestore) {
			const expected = Option.filter(pendingRef.current, item => item.key === payload.key && !startedRef.current)
			if (Option.isNone(expected)) {
				return yield* LobbyError.make({message: 'Restore not expected'})
			}
			const unpacked = Option.getOrUndefined(
				yield* Effect.option(
					Effect.try({
						catch: Function.constVoid,
						try: () => gunzipSync(payload.checkpoint, {maxOutputLength: world.size * 8})
					})
				)
			)
			if (Predicate.isUndefined(unpacked) || unpacked.byteLength !== world.size * 8) {
				abandonPending()
				return yield* LobbyError.make({message: 'Invalid restore archive'})
			}
			const copy = new Uint8Array(unpacked.byteLength)
			copy.set(unpacked)
			const floats = new Float64Array(copy.buffer)
			if (
				!Array.every(Array.fromIterable(floats), isFiniteNumber) ||
				!part.load(floats) ||
				part.m.tick !== clamp(Math.floor(part.m.tick), 0, MAX_WIRE_TICK) ||
				part.m.on[payload.seat] !== 1 ||
				!world.load(floats)
			) {
				abandonPending()
				return yield* LobbyError.make({message: 'Invalid restore checkpoint'})
			}
			const nextLobby = new Lobby(world, part)
			Array.forEach(nextLobby.seats, (seat, slot) => {
				if (world.m.on[slot] !== 1) return
				seat.keepFor(slot === payload.seat ? payload.key : `reserved:${slot}`, nextLobby.clock)
			})
			lobbyRef.current = nextLobby
			const pendingQueue = Option.map(expected, Struct.get('queue'))
			pendingRef.current = Option.none()
			startedRef.current = true
			const now = yield* nowMs
			if (Option.isNone(Option.flatMap(pendingQueue, queue => seatJoin(payload.key, queue, payload.seat, now)))) {
				return yield* LobbyError.make({message: 'Could not reclaim seat after restore'})
			}
		}),
		start: Effect.fn('WorldLobby.start')(function* (record: StartRecord) {
			yield* Effect.logInfo('A device started the game', record)
		})
	}
})

export class WorldLobby extends Context.Service<WorldLobby>()('@deslop/signal/lobby/server/WorldLobby', {
	make: Effect.gen(function* () {
		const plan = yield* (yield* FileSystem.FileSystem).readFile(`${import.meta.dirname}/../bin/lisbon.bin`)
		const bytes = Uint8Array.from(gunzipSync(plan)).buffer
		return yield* makeWorldLobby(() => new City(bytes))
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
