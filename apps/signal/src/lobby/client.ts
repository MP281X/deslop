// Client transport connecting to the single lobby over 4 rotated Effect RPC WebSocket lanes.
import {
	Array,
	Clock,
	Context,
	Deferred,
	Duration,
	Effect,
	FiberSet,
	Function,
	Layer,
	Match,
	MutableRef,
	Number,
	Option,
	Predicate,
	Queue,
	Random,
	Schedule,
	Schema,
	Stream,
	String,
	pipe
} from 'effect'

import {RpcClient} from 'effect/rpc'

import {RpcStream} from '@deslop/runtime/shared/rpc'
import {layerPageProtocol} from '@deslop/runtime/web/client'

import {LobbyAdmin, LobbyInput, LobbyJoin, LobbyName, LobbyRpcs, SeatKey, WORLD_FULL} from './contract.ts'
import type {AdminAction, Arrival, AtlasPin, LobbyEvent, LobbyVisitor} from './contract.ts'

import {hand, saveName} from '#menu/settings.ts'
import type {WireEvent} from '#rules/frame.ts'
import {currentRules} from '#rules/game.ts'
import type {Game} from '#rules/game.ts'
import {clamp, forRange} from '#rules/math.ts'
import {cleanName} from '#rules/names.ts'
import {Phone} from '#rules/phone.ts'
import {BLOCK, FRIENDS, HZ, LANES, WAIT} from '#rules/wire.ts'
import type {ActorInput} from '#rules/wire.ts'
import {RETURN_SEAT} from '#stage/return.ts'
import {SIGNS} from '#stretch/signs.ts'

// Tenths of a second the server may say nothing in play before the line is opened anew, as long as the server waits for him.
const SILENT = 30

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

// A browser opens the sockets to one server one after the other, so on a slow line a seat may take this long.
const SEATED = Duration.seconds(4)
// The first answers come while the phone is busiest: ask a few times before settling down.
const PINGS = pipe(
	Schedule.spaced('150 millis'),
	Schedule.upTo({times: 6}),
	Schedule.concat(Schedule.spaced('1500 millis'))
)

const takeSeat = Option.liftThrowable(() => {
	const kept = sessionStorage.getItem(RETURN_SEAT)
	sessionStorage.removeItem(RETURN_SEAT)
	return kept
})
const leaveSeat = Option.liftThrowable((key: SeatKey) => sessionStorage.setItem(RETURN_SEAT, key))
const clearSeat = Option.liftThrowable(() => sessionStorage.removeItem(RETURN_SEAT))

const randomSeatKey = Effect.map(
	Effect.all([Random.nextIntBetween(1, 1e12), Random.nextIntBetween(1, 1e12)], {concurrency: 1}),
	pair => SeatKey.make(`s-${pair[0]}-${pair[1]}`)
)

// Do not carry a previous departure into the next use of the same slot.
function syncSeals(phone: Phone, keys: readonly number[]) {
	phone.closed.syncSeals(keys)
	phone.live.syncSeals(keys)
}

function clearDepartures(phone: Phone, link: LobbyLink) {
	const away: Float64Array = link.away
	forRange(0, FRIENDS, slot => {
		if (phone.closed.m.on[slot] === 1) away[slot] = 0
	})
}

export type Roster = {
	readonly meet: (visit: number) => Effect.Effect<Arrival>
	readonly pins: () => readonly AtlasPin[]
	readonly seals: () => readonly number[]
	readonly travel: (shrine: number) => Effect.Effect<Arrival>
	readonly visitors: readonly LobbyVisitor[]
}

export class LobbyLink {
	private pins: readonly AtlasPin[] = []
	roster = Option.none<Roster>()
	atMs = 0
	// A clean departure vanishes promptly. A broken connection leaves a dry impression until the lease ends.
	readonly away = new Float64Array(FRIENDS)
	readonly names: string[] = Array.makeBy(FRIENDS, Function.constant(''))
	onEvent: Option.Option<(event: WireEvent) => void> = Option.none()
	phone: Option.Option<Phone> = Option.none()
	// What it costs and does, for who measures the play.
	onReceived: (ms: number) => void = Function.constVoid
	onReplay: (begins: boolean) => void = Function.constVoid
	// Shrines anybody in the lobby has just reclaimed.
	onReclaim: (shrines: number) => void = Function.constVoid
	onRetry: (reason: string) => void = Function.constVoid
	// The fight here was not the server's, and has been put right.
	onRollback: () => void = Function.constVoid
	onSeat: (seat: {readonly kept: boolean}) => void = Function.constVoid
	onState: () => void = Function.constVoid
	// Tells the server that he goes, while there is a line to tell it on.
	goodbye: Effect.Effect<void> = Effect.void
	waitReason = 'connecting'
	private hadSeat = false
	private silence = 0
	private wrong = 0
	private doubted = false
	pingMs = Infinity
	private rttJitterMs = 0
	private frameMs = 16
	private lastTickMs = 0
	private unheardSinceMs = 0
	private wokeMs = -Infinity
	full = false
	ready = false
	admin = false
	serverStep = 0

	readonly makeGame: () => Game
	private readonly adminQueue: Queue.Queue<AdminAction>
	private readonly clockService: Clock.Clock
	private readonly key: SeatKey
	private readonly lanes: readonly Queue.Queue<Uint8Array<ArrayBuffer>>[]
	// The server's state begins the game anew on every connection, and corrects it from then on.
	begun = false
	private readonly doubts: Queue.Queue<void>
	private readonly renames: Queue.Queue<string>
	private wantedName = hand.name
	private faults = 0
	private received = 0
	private clock = 0
	private heard = 0

	get lost() {
		return Option.isSome(this.phone) && (!this.ready || this.nowMs() - this.received > 450)
	}
	private readonly reconnects: Queue.Queue<void>

	private constructor(options: {
		readonly adminQueue: Queue.Queue<AdminAction>
		readonly clockService: Clock.Clock
		readonly doubts: Queue.Queue<void>
		readonly key: SeatKey
		readonly lanes: readonly Queue.Queue<Uint8Array<ArrayBuffer>>[]
		readonly makeGame: () => Game
		readonly reconnects: Queue.Queue<void>
		readonly renames: Queue.Queue<string>
	}) {
		this.adminQueue = options.adminQueue
		this.clockService = options.clockService
		this.doubts = options.doubts
		this.key = options.key
		this.lanes = options.lanes
		this.makeGame = options.makeGame
		this.reconnects = options.reconnects
		this.renames = options.renames
	}

	static readonly make = Effect.fnUntraced(function* (makeGame: () => Game) {
		const key = yield* pipe(
			takeSeat(),
			Option.flatMap(Schema.decodeUnknownOption(SeatKey)),
			Option.match({onNone: () => randomSeatKey, onSome: Effect.succeed})
		)
		const signal = yield* Effect.abortSignal
		addEventListener(
			'pagehide',
			event => {
				if (!event.persisted) leaveSeat(key)
			},
			{signal}
		)
		document.addEventListener(
			'visibilitychange',
			() => {
				if (document.hidden) leaveSeat(key)
				else clearSeat()
			},
			{signal}
		)
		const adminQueue = yield* Queue.sliding<AdminAction>(8)
		const clockService = yield* Clock.Clock
		const doubts = yield* Queue.sliding<void>(1)
		const lanes = yield* Effect.all(
			Array.makeBy(LANES, () => Queue.sliding<Uint8Array<ArrayBuffer>>(1)),
			{concurrency: 1}
		)
		const reconnects = yield* Queue.sliding<void>(1)
		const renames = yield* Queue.sliding<string>(1)
		return new LobbyLink({adminQueue, clockService, doubts, key, lanes, makeGame, reconnects, renames})
	})

	sendAdmin(action: AdminAction) {
		if (!this.admin) return
		Queue.offerUnsafe(this.adminQueue, action)
	}

	rename(name: string) {
		Option.map(cleanName(name), cleaned => {
			this.wantedName = cleaned
			hand.name = cleaned
			hand.shownName = cleaned
			saveName(cleaned)
			Queue.offerUnsafe(this.renames, cleaned)
		})
	}

	nowMs() {
		return Duration.toMillis(Duration.nanos(this.clockService.monotonicTimeNanosUnsafe()))
	}

	// Since the last window ended: the longest the server was silent, how often the fight was not what it said,
	// how unevenly friends' news arrived, the adaptive display delay, and the largest jump drawn.
	network(window: {readonly ends: boolean}) {
		const silence = Number.round(this.silence, 0)
		const wrong = this.wrong
		if (window.ends) {
			this.silence = 0
			this.wrong = 0
		}
		return {
			...Option.match(this.phone, {
				onNone: () => ({delay: 0, jitter: 0, jump: 0}),
				onSome: phone => phone.metrics(window)
			}),
			ping: this.pingMs < Infinity ? Number.round(this.pingMs, 0) : -1,
			silence,
			wrong
		}
	}

	tick(now: number, readInput: (tick: number) => ActorInput) {
		if (!this.ready) return
		const froze = this.lastTickMs > 0 && now - this.lastTickMs > 250
		if (this.lastTickMs > 0 && !froze) {
			const dt = clamp(now - this.lastTickMs, 8, 50)
			this.frameMs = this.frameMs * 0.85 + dt * 0.15
		}
		if (this.lastTickMs > 0 && now - this.lastTickMs > 100) this.wokeMs = now
		this.lastTickMs = now
		if (froze) this.unheardSinceMs = now
		Option.map(this.phone, phone => {
			// Lead the server clock by one-way trip, observed jitter, frame cadence and one block so inputs arrive on time
			// without missing presses or pushing enemy announcements further ahead than needed.
			const oneWayMs = (this.pingMs < Infinity ? this.pingMs : 40) * 0.5
			const frameLead = Math.ceil((this.frameMs * HZ) / 1000)
			const jitterLead = Math.ceil((Number.min(50, this.rttJitterMs) * HZ) / 1000)
			const lead = clamp(Math.ceil((oneWayMs * HZ) / 1000) + jitterLead + BLOCK + frameLead, BLOCK, WAIT)
			const estimate = this.serverStep + lead + Math.floor(((now - this.atMs) * HZ) / 1000)
			if (phone.faults > this.faults) {
				this.wrong += phone.faults - this.faults
				this.faults = phone.faults
				this.doubted = true
				Queue.offerUnsafe(this.doubts, undefined)
			}
			if (this.clock - this.heard > HZ * 0.75) {
				if (this.unheardSinceMs === 0) this.unheardSinceMs = now
				if (now - this.unheardSinceMs > 750) {
					this.ready = false
					this.waitReason = 'unheard'
					Queue.offerUnsafe(this.reconnects, undefined)
					return
				}
			} else {
				this.unheardSinceMs = 0
			}
			phone.play(
				{clock: this.clock, estimate, heard: this.heard, woke: now - this.wokeMs < 500},
				readInput,
				(step, bytes) => {
					const lane = Math.floor(step / BLOCK) % LANES
					const queue = this.lanes[lane]
					if (Predicate.isNotUndefined(queue)) Queue.offerUnsafe(queue, bytes)
				}
			)
		})
	}

	// The server's state has come. Only one that was asked for takes something back.
	righted() {
		if (this.doubted) this.onRollback()
		this.doubted = false
	}

	private readSeals() {
		return Option.match(this.phone, {onNone: () => Array.empty<number>(), onSome: phone => phone.live.seals()})
	}

	private handleEvent(event: LobbyEvent, actions: {readonly meet: Roster['meet']; readonly travel: Roster['travel']}) {
		const setRoster = (visitors: Roster['visitors']) => {
			this.roster = Option.some<Roster>({...actions, pins: () => this.pins, seals: () => this.readSeals(), visitors})
		}
		return Match.valueTags(event, {
			Atlas: notice =>
				Effect.sync(() => {
					this.pins = notice.pins
				}),
			Checkpoint: checkpoint => {
				const unpack = Effect.gen({self: this}, function* () {
					const raw = yield* Effect.tryPromise({
						catch: cause => DecompressError.make({cause, message: 'Checkpoint decompression failed'}),
						try: () => {
							const copy = new Uint8Array(checkpoint.bytes.byteLength)
							copy.set(checkpoint.bytes)
							return new Response(new Blob([copy]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
						}
					})
					const seed = new Float64Array(raw)
					if (!currentRules(seed)) {
						return yield* DecompressError.make({cause: seed.length, message: 'Checkpoint from different rules'})
					}
					this.onState()
					this.admin = checkpoint.admin
					const existing = Option.getOrUndefined(this.phone)
					if (this.begun) {
						if (Predicate.isNotUndefined(existing)) {
							existing.realign(seed)
							this.righted()
							syncSeals(existing, checkpoint.seals)
							clearDepartures(existing, this)
						}
						return
					}
					const reusable = Predicate.isNotUndefined(existing) && existing.slot === checkpoint.slot
					const next = reusable ? existing : new Phone(this.makeGame, checkpoint.slot, seed)
					if (reusable) {
						next.resetDisplay()
						next.realign(seed)
					}
					syncSeals(next, checkpoint.seals)
					next.onReplay = begins => {
						this.onReplay(begins)
					}
					next.show = Option.some(told => {
						Option.map(this.onEvent, hear => {
							hear(told)
						})
					})
					clearDepartures(next, this)
					this.phone = Option.some(next)
					if (Option.isNone(this.roster)) {
						setRoster([])
					}
					this.begun = true
					this.hadSeat = true
					this.faults = 0
					this.received = this.nowMs()
					// A ping of this connection may have been answered while this was unpacked, and knows the clock better.
					if (this.pingMs === Infinity) {
						this.atMs = this.received
						this.serverStep = checkpoint.clock
					}
					this.clock = checkpoint.clock
					this.heard = checkpoint.clock
					this.full = false
					this.ready = true
					this.waitReason = 'connected'
					this.doubted = false
					this.onSeat({kept: reusable})
				})
				// Never swallow an initial Checkpoint failure: fail the stream so runPrimary retries and checks for a newer server version.
				return this.begun
					? Effect.ignore(unpack, {log: 'Warn', message: 'Checkpoint could not be unpacked'})
					: Effect.tapError(unpack, () =>
							Effect.sync(() => {
								this.waitReason = 'checkpoint_failed'
							})
						)
			},
			Departure: notice =>
				Effect.sync(() => {
					this.away[notice.slot] = notice.lost ? this.nowMs() + 20_000 : 0
				}),
			Names: notice =>
				Effect.sync(() => {
					forRange(0, FRIENDS, slot => {
						this.names[slot] = ''
					})
					for (const entry of notice.names) this.names[entry.slot] = entry.name
					Option.map(this.phone, phone => {
						setRoster(Array.filter(notice.names, entry => entry.slot !== phone.slot))
						const mine = this.names[phone.slot] ?? ''
						if (String.isEmpty(mine)) return
						hand.shownName = mine
						// Save only the first generated name for a brand-new browser; never overwrite a saved name on a temporary clash.
						if (String.isEmpty(this.wantedName)) {
							this.wantedName = mine
							hand.name = mine
							saveName(mine)
						}
					})
				}),
			Packet: packet =>
				Effect.sync(() => {
					Option.map(this.phone, phone => {
						const now = this.nowMs()
						this.silence = Number.max(this.silence, now - this.received)
						this.received = now
						this.clock = packet.clock
						this.heard = Number.max(this.heard, packet.heard)
						const before: number = phone.closed.m.tick
						phone.receive(packet.bytes)
						if (phone.closed.m.tick > before) phone.newsArrived(now)
						this.onReceived(this.nowMs() - now)
					})
				}),
			Seals: notice =>
				Effect.sync(() => {
					Option.map(this.phone, phone => {
						this.onReclaim(Array.countBy(notice.seals, key => !phone.closed.cleared(key)))
						syncSeals(phone, notice.seals)
					})
				})
		})
	}

	private sendLane(client: typeof LobbyClient.Service, queue: Queue.Queue<Uint8Array<ArrayBuffer>>, message: string) {
		return Stream.fromQueue(queue).pipe(
			Stream.mapEffect(
				packet =>
					Effect.ignore(client('lobby.input', LobbyInput.make({key: this.key, packet})), {log: 'Debug', message}),
				{concurrency: 4}
			),
			Stream.runDrain
		)
	}

	private runLane(laneIndex: number, line: Layer.Layer<LobbyClient>) {
		const queue = this.lanes[laneIndex]
		if (Predicate.isUndefined(queue)) return Effect.void
		return Layer.fresh(line).pipe(
			Layer.build,
			Effect.flatMap(services => this.sendLane(Context.get(services, LobbyClient), queue, 'Lane input dropped')),
			Effect.scoped,
			Effect.ignoreCause({log: 'Debug', message: 'Input lane reconnecting'}),
			Effect.andThen(Effect.sleep('450 millis')),
			Effect.forever
		)
	}

	// One function per primary line. Selection survives renames, not a reconnect.
	private meetOn(client: typeof LobbyClient.Service) {
		return (visit: number) =>
			client('lobby.meet', {key: this.key, visit}).pipe(
				Effect.tapError(() => Effect.logDebug('Travel interrupted')),
				Effect.orElseSucceed(Function.constant('offline' as const))
			)
	}

	private travelOn(client: typeof LobbyClient.Service) {
		return (shrine: number) =>
			client('lobby.travel', {key: this.key, shrine}).pipe(
				Effect.tapError(() => Effect.logDebug('Shrine travel interrupted')),
				Effect.orElseSucceed(Function.constant('offline' as const))
			)
	}

	private runPrimary(line: Layer.Layer<LobbyClient>) {
		return Layer.fresh(line).pipe(
			Layer.build,
			Effect.flatMap(services => {
				const client = Context.get(services, LobbyClient)
				const actions = {meet: this.meetOn(client), travel: this.travelOn(client)}
				const bestPing = {at: 0}
				const clock = Effect.gen({self: this}, function* () {
					const sent = this.nowMs()
					const serverClock = yield* client('lobby.ping', undefined)
					const now = this.nowMs()
					const rtt = now - sent
					if (this.pingMs === Infinity || rtt <= this.pingMs + 4) {
						this.pingMs = Number.min(this.pingMs, rtt)
						this.atMs = now - rtt * 0.5
						this.serverStep = serverClock
						bestPing.at = now
					} else if (now - bestPing.at > 6000) {
						const curAt = now - rtt * 0.5 - ((serverClock - this.serverStep) * 1000) / HZ
						this.pingMs = this.pingMs * 0.7 + rtt * 0.3
						this.atMs = this.atMs * 0.7 + curAt * 0.3
						bestPing.at = now
					}
					this.rttJitterMs = this.rttJitterMs * 0.75 + Number.max(0, rtt - this.pingMs) * 0.25
				}).pipe(Effect.ignore({log: 'Debug', message: 'Lobby ping missed'}), Effect.repeat(PINGS))
				// The first ping also waits for the line to open, and only on its way there: its clock would run ahead.
				const pinger = client('lobby.ping', undefined).pipe(
					Effect.ignore({log: 'Debug', message: 'First lobby ping missed'}),
					Effect.andThen(clock)
				)

				const doubter = Stream.runForEach(Stream.fromQueue(this.doubts), () =>
					client('lobby.again', {key: this.key}).pipe(
						Effect.ignore({log: 'Debug', message: 'State not asked for'}),
						Effect.andThen(Effect.sleep('1 second'))
					)
				)

				// The other lines open once this one has brought a seat, or they would stand in its way.
				const seat = Deferred.makeUnsafe<void>()

				const adminSender = Stream.runForEach(Stream.fromQueue(this.adminQueue), action =>
					Effect.ignore(client('lobby.admin', LobbyAdmin.make({action, key: this.key})), {
						log: 'Debug',
						message: 'Admin action dropped'
					})
				)
				const renamer = Stream.runForEach(Stream.fromQueue(this.renames), name =>
					Effect.ignore(client('lobby.name', LobbyName.make({key: this.key, name})), {
						log: 'Debug',
						message: 'Name change dropped'
					})
				)
				// A sleeping radio can leave a socket open even before the first checkpoint arrives.
				const events = client('lobby.join', LobbyJoin.make({key: this.key, name: this.wantedName})).pipe(
					Stream.tapError(error =>
						Effect.sync(() => {
							if (Predicate.isTagged(error, 'LobbyError') && error.message === WORLD_FULL) {
								this.full = true
								this.waitReason = 'full'
								MutableRef.increment(SIGNS)
							} else {
								this.waitReason = this.begun ? 'dropped' : 'join_failed'
							}
						})
					),
					Stream.timeoutOrElse({
						duration: SEATED,
						orElse: () =>
							Stream.fromEffectDrain(
								Effect.sync(() => {
									this.waitReason = 'silent'
								})
							)
					}),
					Stream.runForEach(event =>
						Effect.flatMap(this.handleEvent(event, actions), () =>
							this.begun ? Deferred.succeed(seat, undefined) : Effect.void
						)
					)
				)
				// Looks, not time: a page that froze for a while finds what the server said meanwhile on its first look.
				// Also guards against an open stream that sends packets without ever delivering a valid initial Checkpoint.
				const quiet = {looks: 0, since: 0, unseated: 0}
				const silent = Effect.repeat(
					Effect.sync(() => {
						quiet.looks = this.begun && quiet.since === this.received ? Number.increment(quiet.looks) : 0
						quiet.unseated = this.begun ? 0 : Number.increment(quiet.unseated)
						quiet.since = this.received
						const stalled = quiet.looks >= SILENT || quiet.unseated >= SILENT + 10
						if (stalled) this.waitReason = 'silent'
						return stalled
					}),
					{schedule: Schedule.spaced('100 millis'), until: stalled => stalled}
				)

				const goodbye = Effect.scoped(
					Effect.gen({self: this}, function* () {
						const signal = yield* Effect.abortSignal
						const run = yield* FiberSet.makeRuntime()
						this.goodbye = Effect.ignore(client('lobby.leave', {key: this.key}, {discard: true}), {
							log: 'Debug',
							message: 'Already disconnected'
						})
						addEventListener(
							'pagehide',
							() => {
								run(this.goodbye)
							},
							{signal}
						)
						return yield* Stream.fromEventListener(document, 'visibilitychange').pipe(
							Stream.map(() => document.hidden),
							Stream.changes,
							Stream.switchMap(hidden =>
								hidden ? Stream.fromEffect(Effect.andThen(Effect.sleep('1800 millis'), this.goodbye)) : Stream.empty
							),
							Stream.runDrain
						)
					})
				)
				const laneZero = this.lanes[0]
				return Effect.raceAllFirst([
					events,
					silent,
					Queue.take(this.reconnects),
					Effect.all(
						[
							pinger,
							goodbye,
							doubter,
							adminSender,
							renamer,
							Predicate.isNotUndefined(laneZero)
								? this.sendLane(client, laneZero, 'Primary lane input dropped')
								: Effect.never,
							Effect.andThen(
								Deferred.await(seat),
								Effect.all(
									Array.makeBy(Number.decrement(LANES), index => this.runLane(Number.increment(index), line)),
									{concurrency: 'unbounded', discard: true}
								)
							)
						],
						{concurrency: 'unbounded', discard: true}
					)
				])
			}),
			Effect.scoped,
			Effect.ensuring(
				Effect.andThen(
					Effect.sync(() => {
						this.pins = []
						this.roster = Option.none()
						this.begun = false
						this.pingMs = Infinity
						this.rttJitterMs = 0
						this.lastTickMs = 0
						this.unheardSinceMs = 0
						this.ready = false
					}),
					// A packet left for the next line may be ahead of a world that comes back older.
					Effect.forEach(this.lanes, Queue.clear, {concurrency: 1, discard: true})
				)
			)
		)
	}

	play<Needs>(
		line: Layer.Layer<LobbyClient>,
		isSeen: Stream.Stream<boolean>,
		renew: Effect.Effect<void, never, Needs>
	) {
		const backoff = {attempt: 0}
		const connected = this.runPrimary(line).pipe(
			Effect.ignoreCause({log: 'Warn', message: 'Lobby reconnecting'}),
			Effect.andThen(
				Effect.suspend(() => {
					backoff.attempt = this.hadSeat ? 0 : Number.min(4, Number.increment(backoff.attempt))
					this.hadSeat = false
					this.waitReason = this.waitReason === 'connected' ? 'ended' : this.waitReason
					this.onRetry(this.waitReason)
					return Effect.sleep(Duration.millis(Number.min(4000, 350 * 2 ** backoff.attempt)))
				})
			),
			Effect.andThen(renew),
			// A try that ends before the server answers has a reason of its own.
			Effect.andThen(
				Effect.sync(() => {
					this.waitReason = 'connecting'
				})
			),
			Effect.forever
		)
		return isSeen.pipe(
			Stream.switchMap(seen => Stream.fromEffect(seen ? connected : Effect.void)),
			Stream.runDrain
		)
	}
}
