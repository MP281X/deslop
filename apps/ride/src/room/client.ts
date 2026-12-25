// This phone's end of the game: what the server says goes into the world, what happens here goes out. Without a server one rides alone.
import {Array, Context, Effect, Function, Layer, Number, Queue, Schedule, Stream, Tuple} from 'effect'

import {RpcClient} from 'effect/rpc'
import type {RpcClientError} from 'effect/rpc'

import type {AuthError} from '@deslop/runtime/shared/auth'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import {layerPageProtocol} from '@deslop/runtime/web/client'

import {Agreed} from './agreed.ts'
import {News, RideRpcs} from './contract.ts'
import type {Change, Choice, Feeling, RideError} from './contract.ts'

import {World} from '#game/world.ts'
import type {Figures} from '#rig/figures.ts'

export class RideClient extends Context.Service<RideClient>()('@deslop/ride/room/client/RideClient', {
	make: RpcClient.make(RideRpcs.middleware(RpcStream), {disableTracing: true, flatten: true})
}) {
	static readonly layer = Layer.provide(Layer.effect(this, this.make), layerPageProtocol)
}

type Client = typeof RideClient.Service

// Something to tell the server.
type Call = (client: Client) => Effect.Effect<void, AuthError | RideError | RpcClientError.RpcClientError>

export class Room {
	public readonly world: World
	private readonly agreed = new Agreed()
	private readonly calls: Queue.Queue<Call>
	private readonly choices: Queue.Queue<Choice>

	private constructor(
		clay: Figures,
		seed: number,
		queues: {readonly calls: Queue.Queue<Call>; readonly choices: Queue.Queue<Choice>}
	) {
		this.calls = queues.calls
		this.choices = queues.choices
		this.world = new World(
			clay,
			{
				say: word => {
					this.send(client => client('room.say', {word}))
				},
				shatter: giant => {
					this.send(client => client('room.shatter', {giant}))
				}
			},
			seed
		)
	}

	static readonly make = Effect.fnUntraced(function* (clay: Figures, seed: number) {
		const calls = yield* Queue.unbounded<Call>()
		const choices = yield* Queue.sliding<Choice>(1)
		return new Room(clay, seed, {calls, choices})
	})

	private send(call: Call) {
		if (this.agreed.isShared) Queue.offerUnsafe(this.calls, call)
	}

	private settle() {
		this.world.choose(this.agreed.choice())
		Queue.offerUnsafe(this.choices, this.world.choice)
	}

	// Somebody touched the menu on this phone: it plays that way at once, and so do the others a moment later.
	public touch(change: Change) {
		const count = this.agreed.touch(change)
		this.settle()
		this.send(client => client('room.choose', {change, count}))
	}

	public feel(feeling: Feeling) {
		this.send(client => client('room.feel', {feeling}))
	}

	// What the game plays with, now and after every change, for the menu.
	public changes() {
		return Stream.concat(
			Stream.sync(() => this.world.choice),
			Stream.fromQueue(this.choices)
		)
	}

	private hear(news: News) {
		this.agreed.hear(news)
		// First the land, then who rides on it.
		if (News.isAnyOf(['Chosen', 'Welcome'])(news)) this.settle()
		this.world.hear(news)
	}

	private part() {
		this.agreed.part()
		this.world.part()
	}

	// Fifteen times a second where this phone's riders are. Alone, once a second is enough for the next one to find you.
	private marks(tick: number) {
		if (!this.agreed.isShared || (this.world.people() < 2 && tick % 15 !== 0)) return []
		return Array.map(this.world.moved(), figure => figure.mark())
	}

	// In the game until the connection ends.
	private ride(client: Client) {
		// One that fails is not said again: the next position, or the next welcome, says it better.
		const told = Stream.tick('66 millis').pipe(
			Stream.mapAccum(Function.constant(0), tick => Tuple.make(Number.increment(tick), [this.marks(tick)])),
			Stream.filter(Array.isReadonlyArrayNonEmpty),
			Stream.map(marks => (server: Client) => server('room.move', {marks})),
			Stream.merge(Stream.fromQueue(this.calls)),
			Stream.mapEffect(
				call =>
					Effect.ignoreCause(
						Effect.suspend(() => call(client)),
						{log: 'Debug', message: 'The server did not hear it'}
					),
				{concurrency: 16}
			)
		)
		return client('room.join', undefined).pipe(
			Stream.tap(news =>
				Effect.sync(() => {
					this.hear(news)
				})
			),
			Stream.mergeLeft(told),
			Stream.runDrain,
			Effect.ensuring(
				// What was meant for this game is not said in the next one.
				Effect.andThen(
					Effect.sync(() => {
						this.part()
					}),
					Queue.clear(this.calls)
				)
			)
		)
	}

	// A phone that shows something else leaves, and is back as soon as it is looked at.
	public play() {
		const isSeen = Stream.fromEventListener(document, 'visibilitychange').pipe(
			Stream.prepend([undefined]),
			Stream.map(() => !document.hidden),
			Stream.changes
		)
		return Effect.flatMap(RideClient, client =>
			isSeen.pipe(
				Stream.switchMap(seen =>
					seen
						? Stream.fromEffect(
								this.ride(client).pipe(
									Effect.ignore({log: 'Debug', message: 'The ride goes on alone'}),
									Effect.repeat(Schedule.spaced('1.5 seconds'))
								)
							)
						: Stream.empty
				),
				Stream.runDrain
			)
		)
	}
}
