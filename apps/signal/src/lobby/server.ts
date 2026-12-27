// One-lobby Effect server service (replaces multi-room Hall and Bun prototype server).
import {gunzipSync, gzipSync} from 'node:zlib'

import {
	Array,
	Clock,
	Context,
	Duration,
	Effect,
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
	Stream,
	String,
	Struct,
	pipe
} from 'effect'
import type {Cause} from 'effect'

import {LobbyError, LobbyEvent} from './contract.ts'
import type {Feeling, LobbyInput, LobbyJoin, LobbyRestore, StartRecord} from './contract.ts'
import {Lobby} from './room.ts'
import type {PacketSink} from './room.ts'

import {createTestLand} from '#rules/land.ts'
import type {Land} from '#rules/land.ts'
import {forRange, isFiniteNumber} from '#rules/math.ts'
import {Game, StandInMany} from '#rules/simulation.ts'
import type {SimulationFactory} from '#rules/simulation.ts'
import {ACTORS, ENEMIES, FRIENDS, HZ, LANES, isNear} from '#rules/wire.ts'

const REALIGN_TICKS = 60 * HZ
const STAGGER_TICKS = Math.floor(REALIGN_TICKS / FRIENDS)
// A returning client must answer RestoreRequest within 5 s so a stalled browser cannot block others.
const RESTORE_TIMEOUT_MS = 5000
// Wire packets encode ticks as uint32, so restored checkpoints must stay within uint32 range.
const MAX_WIRE_TICK = 0xff_ff_ff_ff

type Connection = {
	readonly key: string
	near: string
	readonly queue: Queue.Queue<LobbyEvent, Cause.Done>
	realignEpoch: number
	readonly send: PacketSink
	readonly slot: number
}

const nowMs = Effect.map(Clock.monotonicTimeNanos, nanos => Duration.toMillis(Duration.nanos(nanos)))

function interestKey(game: Game, slot: number) {
	const self = game.v[slot]
	if (Predicate.isUndefined(self)) return ''
	return pipe(
		Array.makeBy(ACTORS, Function.identity),
		Array.filterMap(index => {
			const other = game.v[index]
			return Predicate.isNotUndefined(other) && isNear(self, other) ? Result.succeed(`${index},`) : Result.failVoid
		}),
		Array.join('')
	)
}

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

export type WorldLobbyOptions = {readonly factory?: SimulationFactory; readonly makeLand?: () => Land}

export const makeWorldLobby = Effect.fnUntraced(function* (options: WorldLobbyOptions = {}) {
	const makeLand = options.makeLand ?? createTestLand
	const factory: SimulationFactory = options.factory ?? (simOptions => new StandInMany(simOptions))
	// Each Game owns its own Land instance so moving platforms advance deterministically per copy.
	const world = new Game(factory, makeLand())
	const limited = new Game(factory, makeLand())
	const flat = new Float64Array(world.size)
	const subset = new Float64Array(world.size)
	const lobbyRef = MutableRef.make(new Lobby(world))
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

	function refreshInterest() {
		for (const connection of MutableHashMap.values(online)) {
			const near = interestKey(world, connection.slot)
			const epoch = Math.floor((lobbyRef.current.clock + connection.slot * STAGGER_TICKS) / REALIGN_TICKS)
			const rosterChanged = connection.near !== near
			const scheduledRealign = !rosterChanged && epoch > connection.realignEpoch
			if (rosterChanged || scheduledRealign) {
				world.save(flat)
				const activeCount = Array.countBy(world.v, Struct.get('on'))
				const snapshot = MutableRef.make(flat)
				if (Number.decrement(String.split(near, ',').length) !== activeCount) {
					limited.load(flat)
					const self = world.v[connection.slot]
					forRange(0, ACTORS, index => {
						const other = world.v[index]
						if (
							limited.m.on[index] === 1 &&
							(Predicate.isUndefined(self) || Predicate.isUndefined(other) || !isNear(self, other))
						) {
							limited.leave(index)
						}
					})
					limited.save(subset)
					snapshot.current = subset
				}
				const compressed = Uint8Array.from(
					gzipSync(new Uint8Array(snapshot.current.buffer, snapshot.current.byteOffset, snapshot.current.byteLength))
				)
				Queue.offerUnsafe(
					connection.queue,
					LobbyEvent.cases.Checkpoint.make({
						bytes: compressed,
						clock: lobbyRef.current.clock,
						enemies: ENEMIES,
						friends: FRIENDS,
						lanes: LANES,
						realign: scheduledRealign,
						slot: connection.slot,
						tick: world.m.tick
					})
				)
				const seat = lobbyRef.current.seats[connection.slot]
				if (Predicate.isNotUndefined(seat)) seat.from = world.m.tick
				// oxlint-disable-next-line @deslop/lint/no-native-method-call -- TypedArray.fill is not Array.fill.
				lobbyRef.current.history.prev.fill(-1)
				connection.near = near
				connection.realignEpoch = epoch
			}
		}
	}

	function seatJoin(key: string, queue: Queue.Queue<LobbyEvent, Cause.Done>, preferred: number, now: number) {
		pipe(
			online,
			MutableHashMap.get(key),
			Option.map(prev => {
				lobbyRef.current.disconnect(prev.slot, prev.send)
				Queue.endUnsafe(prev.queue)
				MutableHashMap.remove(online, key)
			})
		)
		function send(bytes: Uint8Array<ArrayBuffer>) {
			Queue.offerUnsafe(queue, LobbyEvent.cases.Packet.make({bytes}))
		}
		const slot = lobbyRef.current.connect(key, send, preferred)
		if (slot < 0) return Option.none<Connection>()
		const connection: Connection = {
			key,
			near: '',
			queue,
			realignEpoch: Math.floor((lobbyRef.current.clock + slot * STAGGER_TICKS) / REALIGN_TICKS),
			send,
			slot
		}
		MutableHashMap.set(online, key, connection)
		refreshInterest()
		if (MutableHashMap.size(online) === 1) {
			originMsRef.current = now - (lobbyRef.current.clock * 1000) / HZ
		}
		return Option.some(connection)
	}

	// oxlint-disable-next-line repository/every-so-often -- 120 Hz simulation clock pulse runs every 4 ms without per-tick span overhead.
	yield* Effect.gen(function* () {
		if (MutableHashMap.size(online) === 0) return
		const now = yield* nowMs
		const targetClock = Math.floor(((now - originMsRef.current) * HZ) / 1000)
		forRange(0, 12, () => {
			if (lobbyRef.current.clock >= targetClock) return
			lobbyRef.current.pulse()
			if (lobbyRef.current.clock % 12 === 0) refreshInterest()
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
						lobbyRef.current.disconnect(current.slot, current.send)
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
						try: () => gunzipSync(payload.checkpoint, {maxOutputLength: flat.byteLength})
					})
				)
			)
			if (Predicate.isUndefined(unpacked) || unpacked.byteLength !== flat.byteLength) {
				abandonPending()
				return yield* LobbyError.make({message: 'Invalid restore archive'})
			}
			const copy = new Uint8Array(unpacked.byteLength)
			copy.set(unpacked)
			const floats = new Float64Array(copy.buffer)
			const valid = MutableRef.make(true)
			forRange(0, floats.length, index => {
				if (!isFiniteNumber(floats[index] ?? 0)) valid.current = false
			})
			if (
				!valid.current ||
				!limited.load(floats) ||
				Math.floor(limited.m.tick) !== limited.m.tick ||
				!Number.between(limited.m.tick, {maximum: MAX_WIRE_TICK, minimum: 0}) ||
				limited.m.on[payload.seat] !== 1 ||
				!world.load(floats)
			) {
				abandonPending()
				return yield* LobbyError.make({message: 'Invalid restore checkpoint'})
			}
			const nextLobby = new Lobby(world)
			forRange(0, FRIENDS, slot => {
				const seat = nextLobby.seats[slot]
				if (world.m.on[slot] === 1 && Predicate.isNotUndefined(seat)) {
					seat.key = slot === payload.seat ? payload.key : `reserved:${slot}`
					seat.since = nextLobby.clock
				}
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
	make: makeWorldLobby()
}) {
	static readonly layer = Layer.effect(this, this.make)
}
