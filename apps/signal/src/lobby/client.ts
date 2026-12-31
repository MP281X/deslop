// The one line to the lobby: four rotated Effect RPC WebSocket lanes, opened anew for as long as somebody looks at the page.
import {
	Array,
	Cause,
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

import {ServerClock} from './clock.ts'
import {LobbyAdmin, LobbyError, LobbyInput, LobbyJoin, LobbyName, LobbyRpcs, SeatKey, WORLD_FULL} from './contract.ts'
import type {AdminAction, Arrival, AtlasPin, LobbyEvent, LobbyVisitor} from './contract.ts'

import {hand, saveName} from '#menu/settings.ts'
import type {WireEvent} from '#rules/frame.ts'
import {currentRules} from '#rules/game.ts'
import type {Game} from '#rules/game.ts'
import {clamp, forRange} from '#rules/math.ts'
import {cleanName} from '#rules/names.ts'
import {Phone} from '#rules/phone.ts'
import {BLOCK, FRIENDS, HZ, LANES} from '#rules/wire.ts'
import type {ActorInput} from '#rules/wire.ts'
import {LINE, Retries, takeTurn} from '#stage/retries.ts'
import {SIGNS, pictured, unseen} from '#stretch/signs.ts'

// Written only when leaving: opening a second tab during play must give it its own seat.
const RETURN_SEAT = 'signal-seat'
// Tenths of a second the server may say nothing in play before the line is opened anew, as long as the server waits for him.
const SILENT = 30
// A browser opens the sockets to one server one after the other, so on a slow line a seat may take this many.
const SEATED = 40
// Milliseconds the server may go on without hearing him.
const UNHEARD = 750
// Milliseconds without news after which the picture says that the line is lost.
const LOST = 450
// The first answers come while the phone is busiest: ask a few times before settling down.
const PINGS = pipe(
	Schedule.spaced('150 millis'),
	Schedule.upTo({times: 6}),
	Schedule.concat(Schedule.spaced('1500 millis'))
)

class DecompressError extends Schema.TaggedError<DecompressError, {readonly brand: unique symbol}>()(
	'DecompressError',
	{cause: Schema.Unknown, message: Schema.String}
) {}

export class LobbyClient extends Context.Service<LobbyClient>()('@deslop/signal/lobby/client/LobbyClient', {
	make: RpcClient.make(LobbyRpcs.middleware(RpcStream), {disableTracing: true, flatten: true})
}) {
	static readonly layer = Layer.provide(Layer.effect(this, this.make), layerPageProtocol)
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

const unpackState = Effect.fnUntraced(function* (bytes: Uint8Array) {
	const raw = yield* Effect.tryPromise({
		catch: cause => DecompressError.make({cause, message: 'Checkpoint decompression failed'}),
		try: () =>
			new Response(
				new Blob([Uint8Array.from(bytes)]).stream().pipeThrough(new DecompressionStream('gzip'))
			).arrayBuffer()
	})
	const state = new Float64Array(raw)
	if (currentRules(state)) return state
	return yield* DecompressError.make({cause: state.length, message: 'Checkpoint from different rules'})
})

export type Roster = {
	readonly meet: (visit: number) => Effect.Effect<Arrival>
	readonly pins: () => readonly AtlasPin[]
	readonly seals: () => readonly number[]
	readonly travel: (shrine: number) => Effect.Effect<Arrival>
	readonly visitors: readonly LobbyVisitor[]
}

function travels<E>(asked: Effect.Effect<Arrival, E>) {
	return asked.pipe(
		Effect.tapError(() => Effect.logDebug('Travel interrupted')),
		Effect.orElseSucceed(Function.constant('offline' as const))
	)
}

type Client = typeof LobbyClient.Service
// Why there is no seat: how the last try ended, or that one is under way.
type Reason = typeof Reason.Type
const Reason = Schema.Literals([
	'checkpoint_failed',
	'connecting',
	'dropped',
	'ended',
	'full',
	'join_failed',
	'silent',
	'unheard'
])

// One connection, from the first request to the end. The next one starts with nothing of it.
class Line {
	readonly clock = new ServerClock()
	// Ends the line although its sockets may still be open.
	readonly dead = Deferred.makeUnsafe<Reason>()
	readonly seated = Deferred.makeUnsafe<void>()
	// Asks for the state once more.
	readonly doubts: Queue.Queue<void>
	readonly lanes: readonly Queue.Queue<Uint8Array<ArrayBuffer>>[]
	readonly orders: Queue.Queue<AdminAction>
	readonly renames: Queue.Queue<string>
	readonly client: Client
	// The server's state has come: it begins the game anew on every line, and corrects it from then on.
	begun = false
	pins: readonly AtlasPin[] = []
	roster = Option.none<Roster>()
	// When the server was last heard, its step then, and the last of his that it had.
	received = 0
	step = 0
	heard = 0
	// What was wrong with the fight here that the server has been asked about.
	private faults = 0
	private doubted = false
	private lastTick = 0
	private unheardSince = 0

	private constructor(options: {
		readonly client: Client
		readonly doubts: Queue.Queue<void>
		readonly lanes: readonly Queue.Queue<Uint8Array<ArrayBuffer>>[]
		readonly orders: Queue.Queue<AdminAction>
		readonly renames: Queue.Queue<string>
	}) {
		this.client = options.client
		this.doubts = options.doubts
		this.lanes = options.lanes
		this.orders = options.orders
		this.renames = options.renames
	}

	static readonly make = Effect.fnUntraced(function* (client: Client) {
		const lanes = yield* Effect.all(
			Array.makeBy(LANES, () => Queue.sliding<Uint8Array<ArrayBuffer>>(1)),
			{concurrency: 1}
		)
		const doubts = yield* Queue.sliding<void>(1)
		const orders = yield* Queue.sliding<AdminAction>(8)
		const renames = yield* Queue.sliding<string>(1)
		return new Line({client, doubts, lanes, orders, renames})
	})

	begins(now: number, step: number, faults: number) {
		this.begun = true
		this.received = now
		this.step = step
		this.heard = step
		this.faults = faults
		this.clock.begins(now, step)
		Deferred.doneUnsafe(this.seated, Effect.void)
	}

	// Milliseconds since the last picture, none for the first one of the line.
	ticks(now: number) {
		const gap = this.lastTick > 0 ? Option.some(now - this.lastTick) : Option.none<number>()
		this.lastTick = now
		return gap
	}

	// Whether the server still hears him. A page that froze has to be heard anew first.
	isHeard(now: number, options: {readonly froze: boolean}) {
		const late = this.step - this.heard > HZ * 0.75
		if (options.froze || (late && this.unheardSince === 0)) this.unheardSince = now
		else if (!late) this.unheardSince = 0
		return !late || now - this.unheardSince <= UNHEARD
	}

	// Milliseconds the server was silent before this packet.
	hears(now: number, packet: {readonly clock: number; readonly heard: number}) {
		const silence = now - this.received
		this.received = now
		this.step = packet.clock
		this.heard = Number.max(this.heard, packet.heard)
		return silence
	}

	// How often the fight here was not the server's since the last picture. The server is asked for it then.
	doubt(faults: number) {
		const more = faults - this.faults
		if (more === 0) return 0
		this.faults = faults
		this.doubted = true
		Queue.offerUnsafe(this.doubts, undefined)
		return more
	}

	// Whether the state that came was asked for: only then it takes something back.
	settles() {
		const was = this.doubted
		this.doubted = false
		return was
	}

	marks(pins: readonly AtlasPin[]) {
		this.pins = pins
	}

	meets(roster: Roster) {
		this.roster = Option.some(roster)
	}

	// Ends once the server has been silent for too long: a sleeping radio can leave a socket open even before the first
	// state. Looks, not time: a page that froze for a while finds what the server said meanwhile on its first look.
	silent() {
		const quiet = {looks: 0, since: 0}
		return Effect.sync(() => {
			quiet.looks = quiet.since === this.received ? Number.increment(quiet.looks) : 0
			quiet.since = this.received
			return quiet.looks >= (this.begun ? SILENT : SEATED)
		}).pipe(
			Effect.repeat({schedule: Schedule.spaced('100 millis'), until: Function.identity<boolean>}),
			Effect.as('silent' as const)
		)
	}

	reasonOf(error: unknown) {
		if (Schema.is(LobbyError)(error) && error.message === WORLD_FULL) return 'full' as const
		if (Schema.is(DecompressError)(error)) return 'checkpoint_failed' as const
		return this.begun ? ('dropped' as const) : ('join_failed' as const)
	}
}

export class LobbyLink {
	// A clean departure vanishes promptly. A broken connection leaves a dry impression until the lease ends.
	readonly away = new Float64Array(FRIENDS)
	readonly names: string[] = Array.makeBy(FRIENDS, Function.constant(''))
	onEvent: (event: WireEvent) => void = Function.constVoid
	// What it costs and does, for who measures the play.
	onReceived: (ms: number) => void = Function.constVoid
	onReplay: (begins: boolean) => void = Function.constVoid
	// Shrines anybody in the lobby has just reclaimed, and bosses just beaten for the first time.
	onReclaim: (shrines: number) => void = Function.constVoid
	onRetry: (reason: string) => void = Function.constVoid
	// The fight here was not the server's, and has been put right.
	onRollback: () => void = Function.constVoid
	onSeat: (seat: {readonly kept: boolean}) => void = Function.constVoid
	onState: () => void = Function.constVoid
	// The fight, kept from one line to the next while the server keeps his seat.
	phone: Option.Option<Phone> = Option.none()
	full = false
	admin = false

	private line = Option.none<Line>()
	private why: Reason = 'connecting'
	private wantedName = hand.name
	// Milliseconds between two pictures, and when the page last woke from a pause.
	private frameMs = 16
	private wokeAt = -Infinity
	// Of the window being told.
	private silence = 0
	private wrong = 0
	private readonly retries = new Retries(LINE)
	private readonly clockService: Clock.Clock
	private readonly key: SeatKey
	private readonly makeGame: () => Game

	private constructor(options: {
		readonly clockService: Clock.Clock
		readonly key: SeatKey
		readonly makeGame: () => Game
	}) {
		this.clockService = options.clockService
		this.key = options.key
		this.makeGame = options.makeGame
	}

	static readonly make = Effect.fnUntraced(function* (makeGame: () => Game) {
		const key = yield* pipe(
			takeSeat(),
			Option.flatMap(Schema.decodeUnknownOption(SeatKey)),
			Option.match({onNone: () => randomSeatKey, onSome: Effect.succeed})
		)
		const link = new LobbyLink({clockService: yield* Clock.Clock, key, makeGame})
		const signal = yield* Effect.abortSignal
		const run = yield* FiberSet.makeRuntime()
		// A phone may never come back to a hidden page, so the page that opens in its place gets the seat.
		document.addEventListener(
			'visibilitychange',
			() => {
				if (document.hidden) leaveSeat(key)
				else takeSeat()
			},
			{signal}
		)
		addEventListener(
			'pagehide',
			() => {
				leaveSeat(key)
				run(link.goodbye)
			},
			{signal}
		)
		return link
	})

	private get playing() {
		return Option.filter(this.line, line => line.begun)
	}

	get lost() {
		return Option.isSome(this.phone) && !Option.exists(this.playing, line => this.nowMs() - line.received <= LOST)
	}

	get roster() {
		return Option.flatMap(this.line, line => line.roster)
	}

	get waitReason() {
		return Option.isSome(this.playing) ? 'connected' : this.why
	}

	sendAdmin(action: AdminAction) {
		if (!this.admin) return
		Option.map(this.line, line => Queue.offerUnsafe(line.orders, action))
	}

	rename(name: string) {
		Option.map(cleanName(name), cleaned => {
			this.wantedName = cleaned
			hand.name = cleaned
			hand.shownName = cleaned
			saveName(cleaned)
			Option.map(this.line, line => Queue.offerUnsafe(line.renames, cleaned))
		})
	}

	private nowMs() {
		return Duration.toMillis(Duration.nanos(this.clockService.monotonicTimeNanosUnsafe()))
	}

	// Since the last window ended: the longest the server was silent, how often the fight was not what it said,
	// how unevenly friends' news arrived, the adaptive display delay, and the largest jump drawn.
	network(window: {readonly ends: boolean}) {
		const told = {
			...Option.match(this.phone, {
				onNone: () => ({delay: 0, jitter: 0, jump: 0}),
				onSome: phone => phone.metrics(window)
			}),
			ping: Option.match(this.line, {onNone: Function.constant(-1), onSome: line => line.clock.told}),
			silence: Number.round(this.silence, 0),
			wrong: this.wrong
		}
		if (window.ends) {
			this.silence = 0
			this.wrong = 0
		}
		return told
	}

	tick(now: number, readInput: (tick: number) => ActorInput) {
		const line = Option.getOrUndefined(this.playing)
		const phone = Option.getOrUndefined(this.phone)
		if (Predicate.isUndefined(line) || Predicate.isUndefined(phone)) return
		const froze = this.paces(line, now)
		this.wrong += line.doubt(phone.faults)
		if (!line.isHeard(now, {froze})) {
			Deferred.doneUnsafe(line.dead, Effect.succeed('unheard'))
			return
		}
		phone.play(
			{
				clock: line.step,
				estimate: line.clock.aims(now, this.frameMs),
				heard: line.heard,
				woke: now - this.wokeAt < 500
			},
			readInput,
			(step, bytes) => {
				const lane = line.lanes[Math.floor(step / BLOCK) % LANES]
				if (Predicate.isNotUndefined(lane)) Queue.offerUnsafe(lane, bytes)
			}
		)
	}

	// How fast the pictures come. Whether the page stood still since the last one.
	private paces(line: Line, now: number) {
		const gap = Option.getOrElse(line.ticks(now), () => this.frameMs)
		if (gap > 100) this.wokeAt = now
		if (gap > 250) return true
		this.frameMs = this.frameMs * 0.85 + clamp(gap, 8, 50) * 0.15
		return false
	}

	// The server's state has come. It starts a line, and puts right the fight of one that has begun.
	private takes(line: Line, state: Float64Array, seat: {readonly clock: number; readonly slot: number}) {
		const kept = Option.filter(this.phone, phone => phone.slot === seat.slot)
		const phone = Option.getOrElse(kept, () => this.opens(seat.slot, state))
		if (Option.isSome(kept)) {
			if (!line.begun) phone.resetDisplay()
			phone.realign(state)
		}
		forRange(0, FRIENDS, slot => {
			if (phone.closed.m.on[slot] === 1) this.away[slot] = 0
		})
		if (line.begun) {
			if (line.settles()) this.onRollback()
			return
		}
		line.begins(this.nowMs(), seat.clock, phone.faults)
		this.phone = Option.some(phone)
		this.full = false
		this.retries.works()
		this.onSeat({kept: Option.isSome(kept)})
	}

	private opens(slot: number, state: Float64Array) {
		const phone = new Phone(this.makeGame, slot, state)
		phone.onReplay = begins => {
			this.onReplay(begins)
		}
		phone.show = Option.some(told => {
			this.onEvent(told)
		})
		return phone
	}

	private syncSeals(keys: readonly number[]) {
		Option.map(this.phone, phone => {
			phone.closed.syncSeals(keys)
			phone.live.syncSeals(keys)
		})
	}

	// Selection survives renames, not a reconnect: what it asks is asked on this line.
	private meets(line: Line, visitors: readonly LobbyVisitor[]) {
		const actions = Option.getOrElse(line.roster, () => ({
			meet: (visit: number) => travels(line.client('lobby.meet', {key: this.key, visit})),
			pins: () => line.pins,
			seals: () => Option.match(this.phone, {onNone: () => Array.empty<number>(), onSome: phone => phone.live.seals()}),
			travel: (shrine: number) => travels(line.client('lobby.travel', {key: this.key, shrine}))
		}))
		line.meets({...actions, visitors})
	}

	private callsHimself(name: string) {
		if (String.isEmpty(name)) return
		hand.shownName = name
		// Save only the first generated name for a brand-new browser; never overwrite a saved name on a temporary clash.
		if (String.isNonEmpty(this.wantedName)) return
		this.wantedName = name
		hand.name = name
		saveName(name)
	}

	private hears(line: Line, event: LobbyEvent) {
		return Match.valueTags(event, {
			Atlas: notice =>
				Effect.sync(() => {
					line.marks(notice.pins)
				}),
			Checkpoint: checkpoint => {
				const taken = Effect.map(unpackState(checkpoint.bytes), state => {
					this.onState()
					this.admin = checkpoint.admin
					this.takes(line, state, checkpoint)
					this.syncSeals(checkpoint.seals)
					if (Option.isNone(line.roster)) this.meets(line, [])
				})
				// Without the first one there is no fight: the line ends, and a newer server gets a newer page.
				return line.begun ? Effect.ignore(taken, {log: 'Warn', message: 'Checkpoint could not be unpacked'}) : taken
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
						this.meets(
							line,
							Array.filter(notice.names, entry => entry.slot !== phone.slot)
						)
						this.callsHimself(this.names[phone.slot] ?? '')
					})
				}),
			Packet: packet =>
				Effect.sync(() => {
					Option.map(this.phone, phone => {
						const now = this.nowMs()
						this.silence = Number.max(this.silence, line.hears(now, packet))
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
					})
					this.syncSeals(notice.seals)
				})
		})
	}

	// The seat and everything the server says, until the server ends it.
	private listens(line: Line) {
		return line.client('lobby.join', LobbyJoin.make({key: this.key, name: this.wantedName})).pipe(
			Stream.runForEach(event => this.hears(line, event)),
			Effect.as('ended' as const)
		)
	}

	// The first ping also waits for the line to open, and only on its way there: its clock would run ahead.
	private pings(line: Line) {
		const ask = line.client('lobby.ping', undefined)
		const timed = Effect.suspend(() => {
			const sent = this.nowMs()
			return Effect.map(ask, step => {
				line.clock.answers(sent, this.nowMs(), step)
			})
		})
		return ask.pipe(
			Effect.ignore({log: 'Debug', message: 'First lobby ping missed'}),
			Effect.andThen(timed.pipe(Effect.ignore({log: 'Debug', message: 'Lobby ping missed'}), Effect.repeat(PINGS)))
		)
	}

	private sends(client: Client, lane: Queue.Queue<Uint8Array<ArrayBuffer>>) {
		return Stream.fromQueue(lane).pipe(
			Stream.mapEffect(
				packet =>
					Effect.ignore(client('lobby.input', LobbyInput.make({key: this.key, packet})), {
						log: 'Debug',
						message: 'Input dropped'
					}),
				{concurrency: 4}
			),
			Stream.runDrain
		)
	}

	// All he says on this line. The first lane shares its socket; the others open once it has brought a seat, or they
	// would stand in its way. Each socket opens itself again after a drop.
	private speaks(line: Line, layer: Layer.Layer<LobbyClient>) {
		const [first, ...others] = line.lanes
		const doubts = Stream.runForEach(Stream.fromQueue(line.doubts), () =>
			line
				.client('lobby.again', {key: this.key})
				.pipe(Effect.ignore({log: 'Debug', message: 'State not asked for'}), Effect.andThen(Effect.sleep('1 second')))
		)
		const orders = Stream.runForEach(Stream.fromQueue(line.orders), action =>
			Effect.ignore(line.client('lobby.admin', LobbyAdmin.make({action, key: this.key})), {
				log: 'Debug',
				message: 'Admin action dropped'
			})
		)
		const renames = Stream.runForEach(Stream.fromQueue(line.renames), name =>
			Effect.ignore(line.client('lobby.name', LobbyName.make({key: this.key, name})), {
				log: 'Debug',
				message: 'Name change dropped'
			})
		)
		const lanes = Array.map(others, lane =>
			Deferred.await(line.seated).pipe(
				Effect.andThen(Layer.build(Layer.fresh(layer))),
				Effect.flatMap(services => this.sends(Context.get(services, LobbyClient), lane)),
				Effect.scoped
			)
		)
		return Effect.all(
			[
				this.pings(line),
				doubts,
				orders,
				renames,
				...Option.toArray(Option.map(Option.fromUndefinedOr(first), lane => this.sends(line.client, lane))),
				...lanes
			],
			{concurrency: 'unbounded', discard: true}
		)
	}

	// Tells the server that he goes, while there is a line to tell it on.
	private get goodbye() {
		return Option.match(this.line, {
			onNone: () => Effect.void,
			onSome: line =>
				Effect.ignore(line.client('lobby.leave', {key: this.key}, {discard: true}), {
					log: 'Debug',
					message: 'Already disconnected'
				})
		})
	}

	// One line from its first request until it is over, and why it is.
	private connects(layer: Layer.Layer<LobbyClient>) {
		return Layer.build(Layer.fresh(layer)).pipe(
			Effect.flatMap(services => Line.make(Context.get(services, LobbyClient))),
			Effect.tap(line =>
				Effect.sync(() => {
					this.line = Option.some(line)
				})
			),
			Effect.flatMap(line =>
				Effect.catchCause(
					Effect.raceAllFirst([
						this.listens(line),
						line.silent(),
						Deferred.await(line.dead),
						Effect.andThen(this.speaks(line, layer), Effect.never)
					]),
					cause => Effect.as(Effect.logWarning('Lobby reconnecting', cause), line.reasonOf(Cause.squash(cause)))
				)
			),
			Effect.scoped,
			Effect.ensuring(
				Effect.sync(() => {
					this.line = Option.none()
				})
			)
		)
	}

	// Plays while somebody looks at the page, and gives up the seat once nobody does.
	play<Needs>(layer: Layer.Layer<LobbyClient>, renew: Effect.Effect<void, never, Needs>) {
		const connected = Effect.suspend(() => {
			this.why = 'connecting'
			return Effect.tap(this.connects(layer), why =>
				Effect.sync(() => {
					this.why = why
					this.full = why === 'full'
					if (this.full) MutableRef.increment(SIGNS)
					this.onRetry(why)
				})
			)
		}).pipe(Effect.andThen(Effect.suspend(() => takeTurn(this.retries, renew))), Effect.forever)
		return pictured.pipe(
			Effect.andThen(
				Effect.raceFirst(
					connected,
					Effect.andThen(
						unseen,
						Effect.suspend(() => this.goodbye)
					)
				)
			),
			Effect.forever
		)
	}
}
