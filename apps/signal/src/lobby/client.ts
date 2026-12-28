// Client transport connecting to the single lobby over 4 rotated Effect RPC WebSocket lanes.
import {
	Array,
	Clock,
	Context,
	Duration,
	Effect,
	Layer,
	Match,
	Number,
	Option,
	Predicate,
	Queue,
	Random,
	Schedule,
	Schema,
	Stream,
	pipe
} from 'effect'

import {RpcClient} from 'effect/rpc'

import {RpcStream} from '@deslop/runtime/shared/rpc'
import {layerPageProtocol} from '@deslop/runtime/web/client'

import {LobbyInput, LobbyJoin, LobbyRpcs, SeatKey} from './contract.ts'
import type {Feeling, LobbyEvent, StartRecord} from './contract.ts'

import type {WireEvent} from '#rules/frame.ts'
import {currentRules} from '#rules/game.ts'
import type {Game} from '#rules/game.ts'
import {forRange} from '#rules/math.ts'
import {Phone} from '#rules/phone.ts'
import {BLOCK, HZ, LANES} from '#rules/wire.ts'
import type {ActorInput} from '#rules/wire.ts'

// Write only when leaving. A second tab opened from a live game must get its own seat.
const RETURN_SEAT = 'signal-seat'

class DecompressError extends Schema.TaggedError<DecompressError, {readonly brand: unique symbol}>()(
	'DecompressError',
	{cause: Schema.Unknown, message: Schema.String}
) {}

export class LobbyClient extends Context.Service<LobbyClient>()('@deslop/signal/lobby/client/LobbyClient', {
	make: RpcClient.make(LobbyRpcs.middleware(RpcStream), {disableTracing: true, flatten: true})
}) {
	static readonly layer = Layer.provide(Layer.effect(this, this.make), layerPageProtocol)
	static readonly layerWithoutProtocol = Layer.effect(this, this.make)
}

const takeSeat = Option.liftThrowable(() => {
	const kept = sessionStorage.getItem(RETURN_SEAT)
	sessionStorage.removeItem(RETURN_SEAT)
	return kept
})
const leaveSeat = Option.liftThrowable((key: SeatKey) => sessionStorage.setItem(RETURN_SEAT, key))

const randomSeatKey = Effect.map(
	Effect.all([Random.nextIntBetween(1, 1e12), Random.nextIntBetween(1, 1e12)], {concurrency: 1}),
	pair => SeatKey.make(`s-${pair[0]}-${pair[1]}`)
)

export class LobbyLink {
	atMs = 0
	onEvent: Option.Option<(event: WireEvent) => void> = Option.none()
	phone: Option.Option<Phone> = Option.none()
	pingMs = Infinity
	ready = false
	serverStep = 0

	readonly makeGame: () => Game
	private readonly clockService: Clock.Clock
	private readonly feelings: Queue.Queue<Feeling>
	private readonly key: SeatKey
	private readonly lanes: readonly Queue.Queue<Uint8Array<ArrayBuffer>>[]
	// The server's state begins the game anew on every connection, and corrects it from then on.
	begun = false
	private readonly doubts: Queue.Queue<void>
	private faults = 0
	private received = 0

	get lost() {
		return Option.isSome(this.phone) && (!this.ready || this.nowMs() - this.received > 450)
	}
	private readonly reconnects: Queue.Queue<void>
	private readonly starts: Queue.Queue<StartRecord>

	private constructor(options: {
		readonly clockService: Clock.Clock
		readonly doubts: Queue.Queue<void>
		readonly feelings: Queue.Queue<Feeling>
		readonly key: SeatKey
		readonly lanes: readonly Queue.Queue<Uint8Array<ArrayBuffer>>[]
		readonly makeGame: () => Game
		readonly reconnects: Queue.Queue<void>
		readonly starts: Queue.Queue<StartRecord>
	}) {
		this.clockService = options.clockService
		this.doubts = options.doubts
		this.feelings = options.feelings
		this.key = options.key
		this.lanes = options.lanes
		this.makeGame = options.makeGame
		this.reconnects = options.reconnects
		this.starts = options.starts
	}

	static readonly make = Effect.fnUntraced(function* (makeGame: () => Game) {
		const key = yield* pipe(
			takeSeat(),
			Option.flatMap(Schema.decodeUnknownOption(SeatKey)),
			Option.match({onNone: () => randomSeatKey, onSome: Effect.succeed})
		)
		addEventListener(
			'pagehide',
			event => {
				if (!event.persisted) leaveSeat(key)
			},
			{signal: yield* Effect.abortSignal}
		)
		const clockService = yield* Clock.Clock
		const doubts = yield* Queue.sliding<void>(1)
		const feelings = yield* Queue.sliding<Feeling>(2)
		const lanes = yield* Effect.all(
			Array.makeBy(LANES, () => Queue.sliding<Uint8Array<ArrayBuffer>>(4)),
			{concurrency: 1}
		)
		const reconnects = yield* Queue.sliding<void>(1)
		const starts = yield* Queue.sliding<StartRecord>(2)
		return new LobbyLink({clockService, doubts, feelings, key, lanes, makeGame, reconnects, starts})
	})

	nowMs() {
		return Duration.toMillis(Duration.nanos(this.clockService.monotonicTimeNanosUnsafe()))
	}

	feel(feeling: Feeling) {
		Queue.offerUnsafe(this.feelings, feeling)
	}

	reportStart(record: StartRecord) {
		Queue.offerUnsafe(this.starts, record)
	}

	tick(now: number, readInput: (tick: number) => ActorInput) {
		if (!this.ready) return
		Option.map(this.phone, phone => {
			const target = this.serverStep + Math.floor(((now - this.atMs) * HZ) / 1000)
			if (phone.faults > this.faults) {
				this.faults = phone.faults
				Queue.offerUnsafe(this.doubts, undefined)
			}
			if (target - phone.now > 180) {
				this.ready = false
				Queue.offerUnsafe(this.reconnects, undefined)
				return
			}
			forRange(0, 12, () => {
				if (phone.now >= target) return
				const step = Number.increment(phone.now)
				phone.follow(target, readInput)
				if (step % BLOCK === 0) {
					const lane = Math.floor(step / BLOCK) % LANES
					const queue = this.lanes[lane]
					if (Predicate.isNotUndefined(queue)) Queue.offerUnsafe(queue, phone.mine.packet(step))
				}
			})
		})
	}

	private handleEvent(event: LobbyEvent) {
		return Match.valueTags(event, {
			Checkpoint: checkpoint =>
				Effect.ignore(
					Effect.gen({self: this}, function* () {
						const raw = yield* Effect.tryPromise({
							catch: cause => DecompressError.make({cause, message: 'Checkpoint decompression failed'}),
							try: () => {
								const copy = new Uint8Array(checkpoint.bytes.byteLength)
								copy.set(checkpoint.bytes)
								return new Response(
									new Blob([copy]).stream().pipeThrough(new DecompressionStream('gzip'))
								).arrayBuffer()
							}
						})
						const seed = new Float64Array(raw)
						if (!currentRules(seed)) {
							return yield* DecompressError.make({cause: seed.length, message: 'Checkpoint from different rules'})
						}
						if (this.begun) {
							Option.map(this.phone, phone => {
								phone.realign(seed)
							})
							return
						}
						const next = new Phone(this.makeGame, checkpoint.slot, seed)
						next.show = Option.some(told => {
							Option.map(this.onEvent, hear => {
								hear(told)
							})
						})
						this.phone = Option.some(next)
						this.begun = true
						this.faults = 0
						// A new server may be a checkpoint behind the previous clock.
						this.atMs = this.nowMs()
						this.received = this.atMs
						this.serverStep = checkpoint.clock
						this.pingMs = Infinity
						this.ready = true
					}),
					{log: 'Warn', message: 'Checkpoint could not be unpacked'}
				),
			Packet: packet =>
				Effect.sync(() => {
					Option.map(this.phone, phone => {
						this.received = this.nowMs()
						phone.receive(packet.bytes)
					})
				})
		})
	}

	private runLane(laneIndex: number, line: Layer.Layer<LobbyClient>) {
		const queue = this.lanes[laneIndex]
		if (Predicate.isUndefined(queue)) return Effect.void
		return Layer.fresh(line).pipe(
			Layer.build,
			Effect.flatMap(services => {
				const client = Context.get(services, LobbyClient)
				return Stream.runForEach(Stream.fromQueue(queue), packet =>
					Effect.ignore(client('lobby.input', LobbyInput.make({key: this.key, packet})), {
						log: 'Debug',
						message: 'Lane input dropped'
					})
				)
			}),
			Effect.scoped,
			Effect.ignoreCause({log: 'Debug', message: 'Input lane reconnecting'}),
			Effect.andThen(Effect.sleep('450 millis')),
			Effect.forever
		)
	}

	private runPrimary(line: Layer.Layer<LobbyClient>) {
		return Layer.fresh(line).pipe(
			Layer.build,
			Effect.flatMap(services => {
				const client = Context.get(services, LobbyClient)
				const pinger = Effect.gen({self: this}, function* () {
					const sent = this.nowMs()
					const serverClock = yield* client('lobby.ping', undefined)
					const now = this.nowMs()
					const rtt = now - sent
					if (rtt < this.pingMs) {
						this.pingMs = rtt
						this.atMs = now - rtt * 0.5
						this.serverStep = serverClock
					}
				}).pipe(
					Effect.ignore({log: 'Debug', message: 'Lobby ping missed'}),
					Effect.repeat(Schedule.spaced('1500 millis'))
				)

				const doubter = Stream.runForEach(Stream.fromQueue(this.doubts), () =>
					client('lobby.again', {key: this.key}).pipe(
						Effect.ignore({log: 'Debug', message: 'State not asked for'}),
						Effect.andThen(Effect.sleep('1 second'))
					)
				)

				const feeler = Stream.runForEach(Stream.fromQueue(this.feelings), feeling =>
					Effect.ignore(client('lobby.feel', {feeling}), {log: 'Debug', message: 'Telemetry skipped'})
				)

				const starter = Stream.runForEach(Stream.fromQueue(this.starts), record =>
					Effect.ignore(client('lobby.start', {record}), {log: 'Debug', message: 'Start record skipped'})
				)

				// A sleeping radio can leave a socket open even before the first checkpoint arrives.
				const events = client('lobby.join', LobbyJoin.make({key: this.key})).pipe(
					Stream.timeout('1500 millis'),
					Stream.runForEach(event => this.handleEvent(event))
				)

				const laneZero = this.lanes[0]
				return Effect.raceAllFirst([
					events,
					Queue.take(this.reconnects),
					Effect.all(
						[
							pinger,
							doubter,
							feeler,
							starter,
							Predicate.isNotUndefined(laneZero)
								? Stream.runForEach(Stream.fromQueue(laneZero), packet =>
										Effect.ignore(client('lobby.input', LobbyInput.make({key: this.key, packet})), {
											log: 'Debug',
											message: 'Primary lane input dropped'
										})
									)
								: Effect.never,
							Effect.all(
								Array.makeBy(Number.decrement(LANES), index => this.runLane(Number.increment(index), line)),
								{concurrency: 'unbounded', discard: true}
							)
						],
						{concurrency: 'unbounded', discard: true}
					)
				])
			}),
			Effect.scoped,
			Effect.ensuring(
				Effect.sync(() => {
					this.begun = false
					this.pingMs = Infinity
					this.ready = false
				})
			)
		)
	}

	play<Needs>(
		line: Layer.Layer<LobbyClient>,
		isSeen: Stream.Stream<boolean>,
		renew: Effect.Effect<void, never, Needs>
	) {
		const connected = this.runPrimary(line).pipe(
			Effect.ignoreCause({log: 'Debug', message: 'Lobby reconnecting'}),
			Effect.andThen(Effect.sleep('350 millis')),
			Effect.andThen(renew),
			Effect.forever
		)
		return isSeen.pipe(
			Stream.switchMap(seen => Stream.fromEffect(seen ? connected : Effect.void)),
			Stream.runDrain
		)
	}
}
