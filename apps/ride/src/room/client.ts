// This phone's end of the game: twenty times a second it says where its rider is and hears where everybody is. Without a server one rides alone.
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
	Struct,
	pipe
} from 'effect'

import {RpcClient} from 'effect/rpc'

import {RpcStream} from '@deslop/runtime/shared/rpc'
import {layerPageProtocol} from '@deslop/runtime/web/client'

import {Deed, Join, Key, Move, RideRpcs, Run, UNTOLD, changed, digits, Mark} from './contract.ts'
import type {Change, Choice, Feeling, Moved, Welcome} from './contract.ts'
import {Watch} from './watch.ts'

import {World} from '#game/world.ts'
import type {Figures} from '#rig/figures.ts'

export class RideClient extends Context.Service<RideClient>()('@deslop/ride/room/client/RideClient', {
	make: RpcClient.make(RideRpcs.middleware(RpcStream), {disableTracing: true, flatten: true})
}) {
	static readonly layerWithoutProtocol = Layer.effect(this, this.make)
	static readonly layer = Layer.provide(this.layerWithoutProtocol, layerPageProtocol)
}

// Seconds between two moves with friends.
const OFTEN = 0.045
// And without.
const SELDOM = 0.15
// So long the picture waits for the game, or you would see yourself begin somewhere else.
const PATIENCE = 2
// So long without an answer a line is dead.
const SILENT = 1.6
// A new one has to be opened first.
const DEAF = 3

type Sent = {readonly count: number; readonly deed: Deed}
type Asked = {readonly at: number; readonly move: Move}
type Tools = {
	readonly choices: Queue.Queue<Choice>
	readonly clock: Clock.Clock
	readonly feelings: Queue.Queue<Feeling>
	readonly moves: Queue.Queue<Asked>
}

// What the page keeps while it is away.
const Kept = Schema.fromJsonString(Join)

const isChange = Predicate.isTagged('Changed')
const isSlide = Predicate.isTagged('Slid')

// The same slider, a little further.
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
	// Those of the pages this one was opened from, until it has a seat.
	private had: readonly (typeof Key.Type)[] = []

	// Whether the server listens, and whether somebody rode here without a break since it last did.
	private isIn = false
	private isLive = true
	// Whether the first try to find it is over.
	private isTried = false
	// What happened here and the server has not counted yet, and how much there ever was.
	private deeds: readonly Sent[] = []
	private count = 0
	private isUrgent = false
	private said = {at: 0, hold: false}
	// When the server last answered, and its newest answer until the next frame.
	private heard = 0
	private moved = Option.none<Moved>()

	private constructor(
		clay: Figures,
		seed: {readonly dice: number; readonly key: typeof Key.Type; readonly run: typeof Run.Type},
		tools: Tools
	) {
		this.tools = tools
		this.key = seed.key
		this.opened = this.now()
		this.world = new World(
			clay,
			deed => {
				this.tell(deed)
			},
			seed
		)
	}

	// `kept` is what this page kept of its last ride.
	static readonly make = Effect.fnUntraced(function* (clay: Figures, dice: number, kept: Option.Option<string>) {
		const [key, run] = yield* Effect.all([digits, digits], {concurrency: 1})
		const clock = yield* Clock.Clock
		const choices = yield* Queue.sliding<Choice>(1)
		const feelings = yield* Queue.sliding<Feeling>(1)
		const moves = yield* Queue.unbounded<Asked>()
		const seed = {dice, key: Key.make(key), run: Run.make(run)}
		const room = new Room(clay, seed, {choices, clock, feelings, moves})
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

	private join(rode: {readonly isLive: boolean}) {
		return Join.make({
			count: this.count,
			isLive: rode.isLive,
			keys: [this.key, ...this.had],
			mark: this.world.mine.mark(),
			place: this.world.mine.place,
			ride: this.world.save()
		})
	}

	// For the page to keep while it is away.
	keep() {
		const join = this.join({isLive: false})
		// Also while the computer rides: 0 only if nobody ever did.
		const mark = Mark.make(Struct.assign(join.mark, {rode: this.world.rides}))
		return Schema.encodeOption(Kept)(Join.make(Struct.assign(join, {mark})))
	}

	// Without friends only the menu's changes matter to anybody later. A slider that slides on says only the last of it.
	private tell(deed: Deed) {
		if (!isChange(deed) && !this.isIn && this.world.isAlone()) return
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

	// What was agreed on, and on top what was touched here since, so a slider never jumps back under the thumb.
	private settle() {
		const planned = [...Array.map(this.world.coming, next => next.change), ...this.touched()]
		Queue.offerUnsafe(this.tools.choices, Array.reduce(planned, this.world.choice, changed))
	}

	// Somebody touched the menu on this phone. It plays that way a moment later on every phone at once, and here right away while there is no line.
	touch(change: Change) {
		if (!this.isIn) this.world.change(change)
		this.tell(Deed.cases.Changed.make({change}))
		this.settle()
	}

	// What the menu shows, now and after every change.
	changes() {
		return Stream.concat(
			Stream.sync(() => this.world.choice),
			Stream.fromQueue(this.tools.choices)
		)
	}

	private hear(welcome: Welcome) {
		this.heard = this.now()
		// What happened in another game is nothing to this one.
		if (welcome.ride.run !== this.world.run) this.deeds = []
		this.moved = Option.none()
		this.watch.set(this.heard, welcome.ride.seconds)
		this.world.join(welcome, {isLive: this.isLive})
		this.had = []
		this.isIn = true
		this.isLive = true
		this.settle()
	}

	// What happened comes with every answer until this phone has said that it knows.
	private take(moved: Moved, seconds: number) {
		const missing = moved.heard - this.world.heard
		// Too much happened for one answer: the whole game is on its way.
		if (missing > moved.news.length) return
		const news = Array.takeRight(moved.news, missing)
		for (const one of news) this.world.hear(one)
		this.world.move(moved.marks, moved.people, seconds - moved.seconds)
		this.deeds = Array.filter(this.deeds, sent => sent.count > moved.count)
		if (Array.some(news, isChange)) this.settle()
	}

	// Whether the rider is where it stays.
	isReady() {
		return this.isIn || this.isTried || this.now() - this.opened > PATIENCE
	}

	// One frame of the ride. `wall` are seconds of the clock on the wall.
	step(wall: number) {
		const now = this.now()
		const seconds = this.watch.read(now)
		Option.map(this.moved, moved => {
			this.take(moved, seconds - wall)
		})
		this.moved = Option.none()
		this.world.step(wall, this.world.isAlone() ? Option.none() : Option.some(seconds))
		if (this.isIn) this.say(now, seconds)
	}

	// Now and then, and at once when the thumb or a giant leaves no time.
	private say(now: number, seconds: number) {
		const isTurned = this.world.mine.rider.hold !== this.said.hold
		const pause = this.world.people.length > 1 ? OFTEN : SELDOM
		if (!this.isUrgent && !isTurned && now - this.said.at < pause) return
		this.said = {at: now, hold: this.world.mine.rider.hold}
		this.isUrgent = false
		Queue.offerUnsafe(this.tools.moves, {
			at: now,
			move: Move.make({deeds: this.deeds, heard: this.world.heard, mark: this.world.mine.mark(), seconds})
		})
	}

	// One that gets no answer is nothing: the next is on its way.
	private ask(client: typeof RideClient.Service, asked: Asked) {
		return Effect.map(client('room.move', asked.move), moved => {
			this.heard = this.now()
			this.watch.hear(asked.at + moved.waited, this.heard, moved.seconds)
			this.moved = Option.some(moved)
		})
	}

	// In the game until the line is dead.
	private stay(client: typeof RideClient.Service) {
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
					// The line is gone, and with it the answer to what was touched last.
					if (this.isIn) for (const change of this.touched()) this.world.change(change)
					this.isIn = false
					return Queue.clear(this.tools.moves)
				})
			)
		)
	}

	// A phone that shows something else leaves, and is back as soon as it is looked at. Every try has a line of its own, and `again` runs beside each but the first. A server that no longer understands this page dies on it, which is as good as no answer.
	play<Needs>(line: Layer.Layer<RideClient>, isSeen: Stream.Stream<boolean>, again: Effect.Effect<void, never, Needs>) {
		const ride = Layer.fresh(line).pipe(
			Layer.build,
			Effect.flatMap(services => this.stay(Context.get(services, RideClient))),
			Effect.scoped,
			Effect.ignoreCause({log: 'Debug', message: 'The ride goes on alone'}),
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
			Stream.switchMap(seen => Stream.fromEffect(seen ? ride : leave)),
			Stream.runDrain
		)
	}

	feel(feeling: Feeling) {
		Queue.offerUnsafe(this.tools.feelings, feeling)
	}
}
