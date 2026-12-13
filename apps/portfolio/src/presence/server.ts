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
	Queue,
	Number,
	Option,
	Predicate,
	Record,
	Schedule,
	Stream,
	String,
	SubscriptionRef,
	pipe
} from 'effect'

import {SecureRandom} from 'effect/crypto'

import {hasMeaningfulMove} from './shared.ts'

import {Color, PresenceError, Visitor, VisitorId} from '#presence/contract.ts'
import type {GuestKey, JoinVisitor, MoveVisitor, Scene, Visitors} from '#presence/contract.ts'

// A socket's moves average one per 50 ms, 20 a second; one may arrive a whole spacing early, since the network bunches the browser's evenly throttled moves.
const MOVE_SPACING = Duration.millis(50)

const SERVER_BOTS = [
	{
		color: Color.literals[3],
		id: VisitorId.make('server-alpha'),
		name: 'server-alpha',
		xFreq: 0.47,
		xPhase: 0,
		yFreq: 0.71,
		yPhase: 0
	},
	{
		color: Color.literals[5],
		id: VisitorId.make('server-beta'),
		name: 'server-beta',
		xFreq: 0.83,
		xPhase: Math.PI,
		yFreq: 0.53,
		yPhase: Math.PI / 2
	}
] as const

function visitorWithId(id: VisitorId) {
	return (visitor: Visitor) => visitor.id === id
}

export class Presence extends Context.Service<
	Presence,
	{
		readonly join: (payload: JoinVisitor, connection: number) => Stream.Stream<Scene, PresenceError>
		readonly move: (payload: MoveVisitor, connection: number) => Effect.Effect<void, PresenceError>
		readonly visits: Stream.Stream<void>
	}
>()('@deslop/portfolio/presence/server/Presence') {
	static readonly layer = Layer.effect(
		this,
		// Visitor state should not outlive the running room.
		Effect.gen(function* () {
			// Only the first meaningful move per live cursor signals a visit. Neither keys nor coordinates enter the queue.
			const moved = MutableHashSet.empty<VisitorId>()
			const visits = yield* Queue.sliding<void>(1)
			const start = yield* DateTime.now
			const random = yield* SecureRandom.SecureRandom
			// At most 128 visitors and 256 joined sockets; each socket owns one cursor identity and its own move budget.
			const connections = MutableHashMap.empty<number, {due: Option.Option<DateTime.Utc>; id: VisitorId}>()
			// One cursor per guest key; a visitor remains until its last tab closes.
			const room = yield* SubscriptionRef.make<{
				bots: Visitors
				guests: Record<GuestKey, {id: VisitorId; tabs: number}>
				visitors: Visitors
			}>({bots: [], guests: {}, visitors: []})
			// What every joined socket reads: the room at most once per 50 ms, however many cursors changed in between.
			const published = yield* SubscriptionRef.make<{bots: Visitors; visitors: Visitors}>({bots: [], visitors: []})
			const wander = Stream.fromEffectSchedule(
				Effect.map(DateTime.now, now => {
					const seconds = Duration.toSeconds(DateTime.distance(start, now))
					return Array.map(SERVER_BOTS, bot =>
						Visitor.make({
							color: bot.color,
							id: bot.id,
							name: bot.name,
							x: Number.clamp(0.5 + 0.4 * Math.sin(seconds * bot.xFreq + bot.xPhase), {maximum: 0.995, minimum: 0.005}),
							y: Number.clamp(0.5 + 0.4 * Math.cos(seconds * bot.yFreq + bot.yPhase), {maximum: 0.995, minimum: 0.005})
						})
					)
				}),
				Schedule.spaced('55 millis')
			)
			// One untraced timer for the room, interrupted as soon as the last tab leaves.
			yield* SubscriptionRef.changes(room).pipe(
				Stream.map(scene => !Array.isReadonlyArrayEmpty(scene.visitors)),
				Stream.changes,
				Stream.switchMap(occupied => (occupied ? wander : Stream.empty)),
				Stream.runForEach(bots =>
					SubscriptionRef.updateSome(room, scene => {
						if (Array.isReadonlyArrayEmpty(scene.visitors)) return Option.none()
						return Option.some({...scene, bots})
					})
				),
				Effect.forkScoped
			)
			yield* SubscriptionRef.changes(room).pipe(
				Stream.map(scene => ({bots: scene.bots, visitors: scene.visitors})),
				// A second tab of a present guest changes no cursor.
				Stream.changesWith((previous, next) => previous.bots === next.bots && previous.visitors === next.visitors),
				Stream.buffer({capacity: 1, strategy: 'sliding'}),
				Stream.throttle({cost: Array.length, duration: '50 millis', units: 1}),
				Stream.runForEach(scene => SubscriptionRef.set(published, scene)),
				Effect.forkScoped
			)

			// The joined socket's cursor, once its budget allows another move.
			const admit = Effect.fnUntraced(function* (connection: number) {
				const joined = Option.getOrUndefined(MutableHashMap.get(connections, connection))
				if (joined === undefined) return yield* PresenceError.make({message: 'Join the room first'})
				const now = yield* DateTime.now
				const due = Option.getOrElse(joined.due, () => now)
				if (DateTime.isLessThan(now, DateTime.subtractDuration(due, MOVE_SPACING))) {
					return yield* PresenceError.make({message: 'Cursor changes are arriving too fast'})
				}
				joined.due = Option.some(pipe(due, DateTime.max(now), DateTime.addDuration(MOVE_SPACING)))
				return joined.id
			})

			return Presence.of({
				join: (payload, connection) =>
					// The lifetime of a visit stays in the room.
					Stream.withSpan(
						Stream.unwrap(
							Effect.gen(function* () {
								// 48 random bits: unique among 128 visitors and unrelated to the key.
								const fresh = VisitorId.make(
									`v-${pipe(yield* random.uuidV4(), String.replace('-', ''), String.slice(0, 12))}`
								)

								const joined = yield* Effect.acquireRelease(
									SubscriptionRef.modify(room, scene => {
										const guest = Record.get(scene.guests, payload.key)
										if (
											MutableHashMap.has(connections, connection) ||
											MutableHashMap.size(connections) >= 256 ||
											(Option.isNone(guest) && scene.visitors.length >= 128)
										) {
											return [Option.none(), scene]
										}
										const id = Option.match(guest, {onNone: () => fresh, onSome: present => present.id})
										MutableHashMap.set(connections, connection, {due: Option.none(), id})
										return [
											Option.some(id),
											{
												...scene,
												guests: {
													...scene.guests,
													[payload.key]: {
														id,
														tabs: Option.match(guest, {
															onNone: Function.constant(1),
															onSome: present => present.tabs + 1
														})
													}
												},
												visitors: Option.isNone(guest)
													? Array.append(
															scene.visitors,
															Visitor.make({color: payload.color, id, name: payload.name, x: 0.5, y: 0.5})
														)
													: scene.visitors
											}
										]
									}),
									Option.match({
										onNone: () => Effect.void,
										onSome: leaving =>
											SubscriptionRef.update(room, scene => {
												MutableHashMap.remove(connections, connection)
												const guest = Option.getOrUndefined(Record.get(scene.guests, payload.key))
												if (guest === undefined) return scene
												if (guest.tabs > 1) {
													return {
														...scene,
														guests: {...scene.guests, [payload.key]: {id: leaving, tabs: guest.tabs - 1}}
													}
												}
												MutableHashSet.remove(moved, leaving)
												const visitors = Array.filter(scene.visitors, Predicate.not(visitorWithId(leaving)))
												return {
													bots: Array.isReadonlyArrayEmpty(visitors) ? [] : scene.bots,
													guests: Record.remove(scene.guests, payload.key),
													visitors
												}
											})
									})
								)
								if (Option.isNone(joined)) {
									return yield* PresenceError.make({message: 'Room capacity reached or connection already joined'})
								}
								const own = joined.value
								return SubscriptionRef.changes(published).pipe(
									Stream.map(scene => ({...scene, own})),
									Stream.buffer({capacity: 1, strategy: 'sliding'})
								)
							})
						),
						'Presence.join',
						{sampled: false}
					),
				// Anyone may send 20 moves a second per socket, so both presence spans stay unsampled.
				move: Effect.fn('Presence.move', {sampled: false})(function* (payload, connection) {
					const id = yield* admit(connection)
					yield* SubscriptionRef.updateSome(room, scene => {
						const index = Option.getOrUndefined(Array.findFirstIndex(scene.visitors, visitorWithId(id)))
						if (index === undefined) return Option.none()
						const visitor = Option.getOrUndefined(Array.get(scene.visitors, index))
						if (visitor === undefined || !hasMeaningfulMove(visitor, payload)) return Option.none()
						const visitors = Option.getOrUndefined(
							Array.replace(scene.visitors, index, {...visitor, x: payload.x, y: payload.y})
						)
						if (visitors === undefined) return Option.none()
						if (!MutableHashSet.has(moved, id)) {
							MutableHashSet.add(moved, id)
							Queue.offerUnsafe(visits, undefined)
						}
						return Option.some({...scene, visitors})
					})
				}),
				visits: Stream.fromQueue(visits)
			})
		})
	)
}
