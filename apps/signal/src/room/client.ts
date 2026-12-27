// This machine's end of a game: it goes on alone while there is no line, and is everybody's again as soon as there is one.
import {
	Array,
	Clock,
	Context,
	Duration,
	Effect,
	Layer,
	Number,
	Option,
	PubSub,
	Queue,
	Schema,
	Stream,
	pipe
} from 'effect'

import {RpcClient} from 'effect/rpc'

import {RpcStream} from '@deslop/runtime/shared/rpc'
import {layerPageProtocol} from '@deslop/runtime/web/client'

import {Choice, Game, Join, Key, Move, Run, SignalRpcs, UNTOLD, digits} from './contract.ts'
import type {Feeling, Moved, Welcome} from './contract.ts'
import {Watch} from './watch.ts'
import {World} from './world.ts'

import type {Body} from '#rules/body.ts'
import type {Hero} from '#rules/hero.ts'
import {clamp} from '#rules/math.ts'
import {DT, HZ} from '#rules/timings.ts'
import type {Walker} from '#rules/walker.ts'

// Seconds between two moves, unless something begins.
const OFTEN = 0.036
// So long the first picture waits for the server before a game begins alone.
const PATIENCE = 1.2
// So long without an answer a line is dead.
const SILENT = 1.6
// A new line has to be opened first.
const DEAF = 3
// More steps than this at once are not played but passed over.
const LEAP = 16

export class SignalClient extends Context.Service<SignalClient>()('@deslop/signal/room/client/SignalClient', {
	make: RpcClient.make(SignalRpcs.middleware(RpcStream), {disableTracing: true, flatten: true})
}) {
	static readonly layerWithoutProtocol = Layer.effect(this, this.make)
	static readonly layer = Layer.provide(this.layerWithoutProtocol, layerPageProtocol)
}

type Asked = {readonly at: number; readonly move: Move}
type Tools = {
	readonly choices: PubSub.PubSub<Choice>
	readonly clock: Clock.Clock
	readonly feelings: Queue.Queue<Feeling>
	readonly moves: Queue.Queue<Asked>
}

// What a page keeps of its game while it is opened anew.
const KEPT = Schema.fromJsonString(
	Schema.Struct({
		counted: Schema.Int,
		hp: Schema.Finite,
		join: Join,
		spot: Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite])
	})
)

export const FIRST = Choice.make({style: Option.none(), world: 'foundry'})

export class Room {
	choice: Choice = FIRST
	world: World
	private readonly dice: number
	private had: readonly (typeof Key.Type)[] = []
	private heard = 0
	// Whether the server knows this seat, and whether it was asked at all.
	private isIn = false
	private isPlaced = false
	private isTried = false
	private readonly key: typeof Key.Type
	private lag = 0
	private moved: readonly Moved[] = []
	private readonly opened: number
	private pick = Option.none<{readonly choice: Choice; readonly n: number}>()
	private picks = 0
	private run: typeof Run.Type
	private said = 0
	private untold = 0
	private readonly tools: Tools
	private readonly watch = new Watch()

	private constructor(
		seed: {readonly dice: number; readonly key: typeof Key.Type; readonly run: typeof Run.Type},
		tools: Tools
	) {
		this.tools = tools
		this.dice = seed.dice
		this.key = seed.key
		this.run = seed.run
		this.opened = this.now()
		this.watch.set(this.opened, 0)
		this.world = World.fresh(FIRST.world, {dice: seed.dice, id: 1, tick: 0})
		this.world.arrive()
	}

	static readonly make = Effect.fnUntraced(function* (dice: number, kept: Option.Option<string>) {
		const [key, run] = yield* Effect.all([digits, digits], {concurrency: 1})
		const choices = yield* PubSub.sliding<Choice>({capacity: 1, replay: 1})
		const clock = yield* Clock.Clock
		const feelings = yield* Queue.sliding<Feeling>(1)
		const moves = yield* Queue.unbounded<Asked>()
		const room = new Room({dice, key: Key.make(key), run: Run.make(run)}, {choices, clock, feelings, moves})
		pipe(
			kept,
			Option.flatMap(Schema.decodeOption(KEPT)),
			Option.map(one => {
				room.goOn(one)
			})
		)
		return room
	})

	private goOn(kept: typeof KEPT.Type) {
		const game: Game = kept.join.game
		this.had = Array.take(kept.join.keys, 3)
		this.run = game.run
		this.choice = game.choice
		this.world = new World(game.choice.world, game.settled, 1)
		this.world.hero.duelist.countOn(kept.counted)
		this.world.hero.duelist.hp = kept.hp
		this.world.hero.warp(kept.spot)
		this.isPlaced = true
		this.watch.set(this.now(), game.seconds)
	}

	private now() {
		return Duration.toSeconds(Duration.nanos(this.tools.clock.monotonicTimeNanosUnsafe()))
	}

	private asking() {
		return Join.make({
			game: Game.make({
				choice: Option.match(this.pick, {onNone: () => this.choice, onSome: one => one.choice}),
				run: this.run,
				seconds: this.watch.read(this.now()),
				settled: this.world.settled
			}),
			keys: [this.key, ...this.had]
		})
	}

	keep() {
		const hero: Hero = this.world.hero
		const at: Walker = hero.walker
		const body: Body = hero.body
		return Schema.encodeOption(KEPT)({
			counted: hero.duelist.counted,
			hp: hero.duelist.hp,
			join: this.asking(),
			spot: [body.x, body.y, body.z, at.aim, at.tilt]
		})
	}

	// Mine at once, everybody's as soon as the server heard of it.
	choose(choice: Choice) {
		this.picks = Number.increment(this.picks)
		this.pick = Option.some({choice, n: this.picks})
		this.show(choice)
	}

	private show(choice: Choice) {
		if (choice.world !== this.world.choice) {
			this.world = World.fresh(choice.world, {dice: this.dice, id: this.world.id, tick: this.world.tick})
			this.world.arrive()
		}
		this.choice = choice
		PubSub.publishUnsafe(this.tools.choices, choice)
	}

	changes() {
		return Stream.concat(
			Stream.sync(() => this.choice),
			Stream.fromPubSub(this.tools.choices)
		)
	}

	private welcome(welcome: Welcome) {
		const game: Game = welcome.game
		this.heard = this.now()
		this.run = game.run
		this.had = []
		this.isIn = true
		this.moved = []
		const isMine = Option.exists(this.pick, one => one.n > welcome.picked)
		if (!isMine) this.pick = Option.none()
		if (!Number.between(this.watch.read(this.heard) - game.seconds, {maximum: 0.6, minimum: -0.02})) {
			this.watch.set(this.heard, game.seconds)
		}
		// What I picked meanwhile is still on its way, and another welcome will follow it.
		if (isMine && game.choice.world !== this.world.choice) return
		if (!isMine) this.show(game.choice)
		const isUntouched = !this.isPlaced && this.world.isUntouched
		this.world.follow(welcome, Math.floor(this.watch.read(this.heard) * HZ))
		if (isUntouched) this.world.arrive()
		this.isPlaced = true
	}

	isReady() {
		return this.isIn || this.isTried || this.now() - this.opened > PATIENCE
	}

	private take() {
		for (const one of this.moved) {
			if (one.world === this.world.choice) this.world.hear(one.news, one.counted, one.settled)
		}
		this.moved = []
	}

	// How many steps the rules are behind, after so many seconds of pictures.
	step(seconds: number) {
		this.take()
		const behind = this.watch.read(this.now()) * HZ - this.world.tick
		this.lag += seconds * HZ
		if (Math.abs(behind - this.lag) > LEAP) {
			this.lag = Number.max(0, behind)
		} else {
			this.lag += clamp((behind - this.lag) * 0.05, -0.05, 0.05)
		}
		if (this.lag > LEAP) {
			this.world.skip(this.world.tick + Math.floor(this.lag - LEAP))
			this.lag = LEAP
		}
		const steps = Number.max(0, Number.round(this.lag, 0))
		this.lag -= steps
		return steps
	}

	// Nobody plays yet: the world is still being opened, and the others see me stand.
	wait() {
		this.take()
		this.world.skip(Math.floor(this.watch.read(this.now()) * HZ))
		this.say()
	}

	// Tells the server where I am and what I did.
	say() {
		const now = this.now()
		if (!(this.world.isUrgent || this.world.hero.duelist.counted > this.untold) && now - this.said < OFTEN - DT / 2) {
			return
		}
		this.said = now
		this.untold = this.world.hero.duelist.counted
		const mark = this.world.mark()
		if (!this.isIn) return
		Queue.offerUnsafe(this.tools.moves, {
			at: now,
			move: Move.make({
				deeds: Array.takeRight(this.world.deeds, UNTOLD),
				mark,
				pick: this.pick,
				world: this.world.choice
			})
		})
	}

	private ask(client: typeof SignalClient.Service, asked: Asked) {
		return Effect.map(client('room.move', asked.move), moved => {
			this.heard = this.now()
			if (!this.isIn) return
			this.watch.hear(asked.at + moved.waited, this.heard, moved.seconds)
			this.moved = [...this.moved, moved]
		})
	}

	private stay(client: typeof SignalClient.Service) {
		this.heard = this.now()
		const told = Stream.mapEffect(
			Stream.fromQueue(this.tools.moves),
			asked => Effect.ignoreCause(this.ask(client, asked), {log: 'Debug', message: 'The server missed a move'}),
			{concurrency: 'unbounded'}
		)
		return client('room.join', this.asking()).pipe(
			Stream.map(welcome => {
				this.welcome(welcome)
			}),
			Stream.merge(told),
			Stream.merge(Stream.mapEffect(Stream.fromQueue(this.tools.feelings), feeling => client('room.feel', {feeling}))),
			Stream.runDrain,
			Effect.raceFirst(
				Effect.repeat(Effect.sleep('200 millis'), {until: () => this.now() - this.heard > (this.isIn ? SILENT : DEAF)})
			),
			Effect.ensuring(
				Effect.suspend(() => {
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
		const game = Layer.fresh(line).pipe(
			Layer.build,
			Effect.flatMap(services => this.stay(Context.get(services, SignalClient))),
			Effect.scoped,
			Effect.ignoreCause({log: 'Debug', message: 'The game goes on alone'}),
			Effect.andThen(() => {
				this.isTried = true
				return Effect.sleep('250 millis')
			}),
			Effect.andThen(Effect.forkChild(again)),
			Effect.forever
		)
		return isSeen.pipe(
			Stream.switchMap(seen => Stream.fromEffect(seen ? game : Effect.void)),
			Stream.runDrain
		)
	}

	feel(feeling: Feeling) {
		Queue.offerUnsafe(this.tools.feelings, feeling)
	}
}
