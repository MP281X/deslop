// This machine's end of the fight: fast ticks with friends, instant send on cuts/dodges/parries, smooth recovery after disconnects or server restarts.
import {
	Array,
	Clock,
	Context,
	Duration,
	Effect,
	Layer,
	Number,
	Option,
	Predicate,
	Queue,
	Schema,
	Stream,
	pipe
} from 'effect'

import {RpcClient} from 'effect/rpc'

import {RpcStream} from '@deslop/runtime/shared/rpc'
import {layerPageProtocol} from '@deslop/runtime/web/client'

import {Deed, Join, Key, Move, SignalRpcs, Run, UNTOLD, changed, digits} from './contract.ts'
import type {Change, Choice, Feeling, Moved, Welcome} from './contract.ts'
import {Watch} from './watch.ts'
import {World} from './world.ts'

import type {FighterInput} from '#rules/sim.ts'

export class SignalClient extends Context.Service<SignalClient>()('@deslop/signal/room/client/SignalClient', {
	make: RpcClient.make(SignalRpcs.middleware(RpcStream), {disableTracing: true, flatten: true})
}) {
	static readonly layerWithoutProtocol = Layer.effect(this, this.make)
	static readonly layer = Layer.provide(this.layerWithoutProtocol, layerPageProtocol)
}

// Seconds between two moves with friends (~28 Hz for tight combat feel).
const OFTEN = 0.036
// And when alone (still keeps boss and broken floor synced with the server for late joiners).
const SELDOM = 0.06
// So long the picture waits for the server on first open before showing solo immediately.
const PATIENCE = 1.2
// So long without an answer a line is dead.
const SILENT = 1.6
// A new line has to be opened first.
const DEAF = 3

type Sent = {readonly count: number; readonly deed: Deed}
type Asked = {readonly at: number; readonly move: Move}
type Tools = {
	readonly choices: Queue.Queue<Choice>
	readonly clock: Clock.Clock
	readonly feelings: Queue.Queue<Feeling>
	readonly moves: Queue.Queue<Asked>
}

const Kept = Schema.fromJsonString(Join)

const isChange = Predicate.isTagged('Changed')
const isSlide = Predicate.isTagged('Slid')

function slidesOn(before: Deed, deed: Deed) {
	if (!isChange(before) || !isChange(deed)) return false
	return isSlide(before.change) && isSlide(deed.change) && before.change.slider === deed.change.slider
}

export class Room {
	readonly world: World
	private readonly tools: Tools
	private readonly watch = new Watch()
	private readonly opened: number
	private readonly key: typeof Key.Type
	private had: readonly (typeof Key.Type)[] = []

	private isIn = false
	private isLive = true
	private isTried = false
	private deeds: readonly Sent[] = []
	private count = 0
	private isUrgent = false
	private said = {at: 0, n: 0, s: 'free'}
	private heard = 0
	private moved = Option.none<Moved>()

	private constructor(
		seed: {
			readonly dice: number
			readonly key: typeof Key.Type
			readonly learn?: boolean
			readonly run: typeof Run.Type
		},
		tools: Tools
	) {
		this.tools = tools
		this.key = seed.key
		this.opened = this.now()
		this.world = new World(deed => {
			this.tell(deed)
		}, seed)
	}

	static readonly make = Effect.fnUntraced(function* (
		dice: number,
		kept: Option.Option<string>,
		options: {readonly learn?: boolean} = {}
	) {
		const [key, run] = yield* Effect.all([digits, digits], {concurrency: 1})
		const clock = yield* Clock.Clock
		const choices = yield* Queue.sliding<Choice>(1)
		const feelings = yield* Queue.sliding<Feeling>(1)
		const moves = yield* Queue.unbounded<Asked>()
		const seed = {
			dice,
			key: Key.make(key),
			...(Predicate.isUndefined(options.learn) ? {} : {learn: options.learn}),
			run: Run.make(run)
		}
		const room = new Room(seed, {choices, clock, feelings, moves})
		pipe(
			kept,
			Option.flatMap(Schema.decodeOption(Kept)),
			Option.map(join => {
				room.isLive = false
				room.had = Array.take(join.keys, 3)
				room.count = join.count
				room.world.restore(join)
			})
		)
		return room
	})

	private now() {
		return Duration.toSeconds(Duration.nanos(this.tools.clock.monotonicTimeNanosUnsafe()))
	}

	private join(options: {readonly isLive: boolean}) {
		return Join.make({
			count: this.count,
			fight: this.world.save(),
			isLive: options.isLive,
			keys: [this.key, ...this.had],
			mark: this.world.mark(),
			place: this.world.place
		})
	}

	keep() {
		return Schema.encodeOption(Kept)(this.join({isLive: false}))
	}

	private tell(deed: Deed) {
		if (!isChange(deed) && !this.isIn) return
		this.count = Number.increment(this.count)
		this.deeds = pipe(
			this.deeds,
			Array.filter(sent => !slidesOn(sent.deed, deed)),
			Array.append({count: this.count, deed}),
			Array.takeRight(UNTOLD)
		)
		this.isUrgent ||= !isChange(deed)
	}

	private touched() {
		return Array.flatMap(this.deeds, sent => (isChange(sent.deed) ? [sent.deed.change] : []))
	}

	private settle() {
		const planned = [...Array.map(this.world.coming, next => next.change), ...this.touched()]
		Queue.offerUnsafe(this.tools.choices, Array.reduce(planned, this.world.choice, changed))
	}

	touch(change: Change) {
		if (!this.isIn) this.world.change(change)
		this.tell(Deed.cases.Changed.make({change}))
		this.settle()
	}

	changes() {
		return Stream.concat(
			Stream.sync(() => this.world.choice),
			Stream.fromQueue(this.tools.choices)
		)
	}

	private hear(welcome: Welcome) {
		this.heard = this.now()
		if (welcome.fight.run !== this.world.run) this.deeds = []
		this.moved = Option.none()
		this.watch.set(this.heard, welcome.fight.seconds)
		this.world.join(welcome, {isLive: this.isLive})
		this.had = []
		this.isIn = true
		this.isLive = true
		this.settle()
	}

	private take(moved: Moved, seconds: number) {
		const missing = moved.heard - this.world.heard
		if (missing > moved.news.length) return
		const news = Array.takeRight(moved.news, Number.max(0, missing))
		for (const one of news) this.world.hear(one)
		this.deeds = Array.filter(this.deeds, sent => sent.count > moved.count)
		this.world.applyMoved(moved, {
			hasUntold: !Array.every(this.deeds, sent => isChange(sent.deed)),
			late: seconds - moved.seconds
		})
		if (Array.some(news, isChange)) this.settle()
	}

	isReady() {
		return this.isIn || this.isTried || this.now() - this.opened > PATIENCE
	}

	step(wall: number, input: FighterInput) {
		const now = this.now()
		const seconds = this.watch.read(now)
		Option.map(this.moved, moved => {
			this.take(moved, seconds - wall)
		})
		this.moved = Option.none()
		this.world.step(wall, input, this.isIn ? Option.some(seconds) : Option.none())
		if (this.isIn) this.say(now, seconds)
	}

	private say(now: number, seconds: number) {
		const stateChanged = this.world.mine.s !== this.said.s || this.world.mine.n !== this.said.n
		const pause = this.world.people.length > 1 ? OFTEN : SELDOM
		if (!this.isUrgent && !stateChanged && now - this.said.at < pause) return
		this.said = {at: now, n: this.world.mine.n, s: this.world.mine.s}
		this.isUrgent = false
		Queue.offerUnsafe(this.tools.moves, {
			at: now,
			move: Move.make({
				deeds: this.deeds,
				hand: this.world.hand(),
				heard: this.world.heard,
				mark: this.world.mark(),
				seconds
			})
		})
	}

	private ask(client: typeof SignalClient.Service, asked: Asked) {
		return Effect.map(client('room.move', asked.move), moved => {
			this.heard = this.now()
			this.watch.hear(asked.at + moved.waited, this.heard, moved.seconds)
			this.moved = Option.some(moved)
		})
	}

	private stay(client: typeof SignalClient.Service) {
		this.heard = this.now()
		const told = Stream.mapEffect(
			Stream.fromQueue(this.tools.moves),
			asked => Effect.ignoreCause(this.ask(client, asked), {log: 'Debug', message: 'The server missed a move'}),
			{concurrency: 'unbounded'}
		)
		return client('room.join', this.join({isLive: this.isLive})).pipe(
			Stream.map(welcome => {
				this.hear(welcome)
			}),
			Stream.merge(told),
			Stream.merge(Stream.mapEffect(Stream.fromQueue(this.tools.feelings), feeling => client('room.feel', {feeling}))),
			Stream.runDrain,
			Effect.raceFirst(
				Effect.repeat(Effect.sleep('200 millis'), {until: () => this.now() - this.heard > (this.isIn ? SILENT : DEAF)})
			),
			Effect.ensuring(
				Effect.suspend(() => {
					if (this.isIn) {
						for (const change of this.touched()) this.world.change(change)
						this.world.disconnect()
					}
					this.isIn = false
					return Queue.clear(this.tools.moves)
				})
			)
		)
	}

	play<Needs>(
		line: Layer.Layer<SignalClient>,
		isSeen: Stream.Stream<boolean>,
		again: Effect.Effect<void, never, Needs>
	) {
		const fight = Layer.fresh(line).pipe(
			Layer.build,
			Effect.flatMap(services => this.stay(Context.get(services, SignalClient))),
			Effect.scoped,
			Effect.ignoreCause({log: 'Debug', message: 'The fight goes on alone'}),
			Effect.andThen(() => {
				this.isTried = true
				return Effect.sleep('250 millis')
			}),
			Effect.andThen(Effect.forkChild(again)),
			Effect.forever
		)
		const leave = Effect.sync(() => {
			this.isLive = false
		})
		return isSeen.pipe(
			Stream.switchMap(seen => Stream.fromEffect(seen ? fight : leave)),
			Stream.runDrain
		)
	}

	feel(feeling: Feeling) {
		Queue.offerUnsafe(this.tools.feelings, feeling)
	}
}
