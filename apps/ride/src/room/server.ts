import {
	Array,
	Context,
	DateTime,
	Duration,
	Effect,
	Function,
	Layer,
	MutableHashMap,
	MutableHashSet,
	Option,
	Order,
	Predicate,
	Queue,
	Schedule,
	Stream,
	Struct,
	pipe
} from 'effect'

import {News, PLACES, RideError, TODAY, changed} from '#room/contract.ts'
import type {Change, Choice, Feeling, Mark, Place, Word} from '#room/contract.ts'

// A phone says where it is at least once a second. One that went silent, locked or out of reach, gives its place back.
const SILENT = '8 seconds'
// How long a game without phones is kept.
const WAITS = '1 minute'

const AHEAD = Order.mapInput(Order.Number, (mark: Mark) => mark.s)

type Phone = {
	// The last of its changes the choice holds.
	count: number
	heard: DateTime.Utc
	mark: Option.Option<Mark>
	readonly news: Queue.Queue<News>
	readonly place: Place
}

// One game: its phones by place, the giants they broke, what they chose, when it began, and when the last phone left. It waits a minute for one that was only locked, then it ends.
type Game = {
	readonly began: DateTime.Utc
	broke: readonly number[]
	choice: Choice
	left: DateTime.Utc
	readonly phones: MutableHashMap.MutableHashMap<Place, Phone>
}

// A phone too slow to take its news misses positions, which the next one makes good, and nothing else.
function tell(game: Game, news: News, but: Option.Option<Phone> = Option.none()) {
	return pipe(
		game.phones,
		MutableHashMap.values,
		Array.filter(
			phone =>
				!Option.exists(but, one => one === phone) &&
				!(Predicate.isTagged(news, 'Moved') && Queue.sizeUnsafe(phone.news) > 32)
		),
		Effect.forEach(phone => Queue.offer(phone.news, news), {concurrency: 1, discard: true})
	)
}

// The first place that is taken moves the computer's riders.
function ownerOf(game: Game) {
	return pipe(
		Array.fromIterable(MutableHashMap.keys(game.phones)),
		Option.liftPredicate(Array.isArrayNonEmpty),
		Option.map(places => Array.min(places, Order.Number))
	)
}

function tellCrew(game: Game) {
	const places = Array.sort(MutableHashMap.keys(game.phones), Order.Number)
	const owner = Option.getOrUndefined(ownerOf(game))
	return Predicate.isUndefined(owner) ? Effect.void : tell(game, News.cases.Crew.make({owner, places}))
}

export class Rooms extends Context.Service<Rooms>()('@deslop/ride/room/server/Rooms', {
	// Games live in memory: a restart begins them anew, and every phone joins again by itself.
	make: Effect.sync(() => {
		const games = MutableHashSet.empty<Game>()
		const seats = MutableHashMap.empty<number, {readonly game: Game; readonly phone: Phone}>()

		const seatOf = Effect.fnUntraced(function* (connection: number) {
			const seat = Option.getOrUndefined(MutableHashMap.get(seats, connection))
			if (Predicate.isUndefined(seat)) return yield* RideError.make({message: 'Join a game first'})
			return seat
		})

		const enter = Effect.fnUntraced(function* (connection: number) {
			const now = yield* DateTime.now
			for (const old of Array.fromIterable(games)) {
				const isOver = DateTime.isLessThan(old.left, DateTime.subtractDuration(now, WAITS))
				if (MutableHashMap.isEmpty(old.phones) && isOver) MutableHashSet.remove(games, old)
			}
			const open = Array.filter(Array.fromIterable(games), old => MutableHashMap.size(old.phones) < PLACES.length)
			// Where somebody is, before one that waits.
			const game = pipe(
				open,
				Array.findFirst(old => !MutableHashMap.isEmpty(old.phones)),
				Option.orElse(() => Array.last(open)),
				Option.getOrElse(
					() => ({began: now, broke: [], choice: TODAY, left: now, phones: MutableHashMap.empty()}) satisfies Game
				)
			)
			const place = pipe(
				PLACES,
				Array.findFirst(free => !MutableHashMap.has(game.phones, free)),
				Option.getOrElse(Function.constant(PLACES[0]))
			)
			const phone: Phone = {count: 0, heard: now, mark: Option.none(), news: yield* Queue.unbounded<News>(), place}
			// Whoever rides furthest ahead is where the fun is.
			const marks = pipe(
				Array.fromIterable(MutableHashMap.values(game.phones)),
				Array.map(Struct.get('mark')),
				Array.getSomes
			)
			const near = Array.isArrayNonEmpty(marks) ? Option.some(Array.max(marks, AHEAD)) : Option.none()
			MutableHashSet.add(games, game)
			MutableHashMap.set(game.phones, place, phone)
			const seat = {game, phone}
			MutableHashMap.set(seats, connection, seat)
			yield* Queue.offer(
				phone.news,
				News.cases.Welcome.make({
					broke: game.broke,
					choice: game.choice,
					near,
					place,
					seconds: Duration.toSeconds(DateTime.distance(game.began, now))
				})
			)
			yield* tellCrew(game)
			return seat
		})

		const leave = Effect.fnUntraced(function* (connection: number, seat: {readonly game: Game; readonly phone: Phone}) {
			const game: Game = seat.game
			// Only its own seat, never a later one of the same connection.
			if (
				pipe(
					seats,
					MutableHashMap.get(connection),
					Option.exists(last => last === seat)
				)
			) {
				MutableHashMap.remove(seats, connection)
			}
			MutableHashMap.remove(game.phones, seat.phone.place)
			game.left = yield* DateTime.now
			// Whoever comes next starts at the first giant.
			if (MutableHashMap.isEmpty(game.phones)) game.broke = []
			yield* tellCrew(game)
		})

		return {
			choose: Effect.fn('Rooms.choose')(function* (change: Change, count: number, connection: number) {
				const seat = yield* seatOf(connection)
				seat.game.choice = changed(seat.game.choice, change)
				seat.phone.count = count
				yield* Effect.forEach(
					MutableHashMap.values(seat.game.phones),
					phone => Queue.offer(phone.news, News.cases.Chosen.make({choice: seat.game.choice, count: phone.count})),
					{concurrency: 1, discard: true}
				)
			}),
			// The phones' own numbers, in the server's log.
			feel: Effect.fn('Rooms.feel')(function* (feeling: Feeling) {
				yield* Effect.logInfo('A phone rode for ten seconds', feeling)
			}),
			join: (connection: number) =>
				Stream.unwrap(
					Effect.map(
						Effect.acquireRelease(enter(connection), seat => leave(connection, seat)),
						seat =>
							Stream.interruptWhen(
								Stream.fromQueue(seat.phone.news),
								Effect.repeat(DateTime.now, {
									schedule: Schedule.spaced('2 seconds'),
									until: now => DateTime.isLessThan(seat.phone.heard, DateTime.subtractDuration(now, SILENT))
								})
							)
					)
				),
			// Fifteen times a second from each phone, so its span stays unsampled.
			move: Effect.fn('Rooms.move', {sampled: false})(function* (marks: readonly Mark[], connection: number) {
				const seat = yield* seatOf(connection)
				seat.phone.heard = yield* DateTime.now
				seat.phone.mark = Array.findFirst(marks, mark => mark.place === seat.phone.place)
				const isOwner = Option.contains(ownerOf(seat.game), seat.phone.place)
				const own = Array.filter(
					marks,
					mark => mark.place === seat.phone.place || (isOwner && !MutableHashMap.has(seat.game.phones, mark.place))
				)
				yield* tell(seat.game, News.cases.Moved.make({marks: own}), Option.some(seat.phone))
			}),
			say: Effect.fn('Rooms.say')(function* (word: Word, connection: number) {
				const seat = yield* seatOf(connection)
				yield* tell(seat.game, News.cases.Said.make({from: seat.phone.place, word}), Option.some(seat.phone))
			}),
			shatter: Effect.fn('Rooms.shatter')(function* (giant: number, connection: number) {
				const seat = yield* seatOf(connection)
				if (Array.contains(seat.game.broke, giant)) return
				// A late joiner only meets the ones ahead.
				seat.game.broke = [...Array.takeRight(seat.game.broke, 40), giant]
				yield* tell(seat.game, News.cases.Broke.make({giant, place: seat.phone.place}), Option.some(seat.phone))
			})
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
