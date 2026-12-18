import {
	Number,
	Array,
	Context,
	DateTime,
	Duration,
	Effect,
	Function,
	Layer,
	MutableHashMap,
	MutableRef,
	MutableHashSet,
	HashSet,
	Option,
	Predicate,
	Queue,
	Record,
	Schedule,
	Schema,
	Stream,
	String,
	Struct,
	SubscriptionRef,
	pipe
} from 'effect'

import {SecureRandom} from 'effect/crypto'

import type {Guest} from '@deslop/runtime/server/guests'

import {
	BOT_COLORS,
	ROOM_SIZE,
	Color,
	MoveVisitor,
	PresenceError,
	Scene,
	Visitor,
	VisitorId
} from '#presence/contract.ts'
import type {JoinVisitor, Visitors, VisitReport} from '#presence/contract.ts'
import {NO_VISITS, VisitLog} from '#presence/visits.ts'

function availableColor(visitors: readonly Visitor[], preferred: Color) {
	const used = HashSet.fromIterable(pipe(visitors, Array.map(Struct.get('color')), Array.appendAll(BOT_COLORS)))
	if (!HashSet.has(used, preferred)) return preferred
	// The palette covers the whole room, and capacity is checked before joining.
	return pipe(
		Color.literals,
		Array.findFirst(candidate => !HashSet.has(used, candidate)),
		Option.getOrElse(Function.constant(preferred))
	)
}

// Only GitHub accounts with public login names have a label. Gateway also names tailnet
// logins, the local developer (github:0) and accounts with placeholder display names.
export type GitHubLogin = typeof GitHubLogin.Type
export const GitHubLogin = Schema.String.check(
	Schema.isMaxLength(39),
	Schema.isPattern(/^[a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*$/u)
)

// A socket's moves average one per 50 ms, 20 a second; one may arrive a whole spacing early, since the network bunches the browser's evenly throttled moves.
const MOVE_SPACING = Duration.millis(50)

const SERVER_BOTS = [
	{
		color: BOT_COLORS[0],
		id: VisitorId.make('server-alpha'),
		name: 'Alpha · bot',
		xFreq: 0.47,
		xPhase: 0,
		yFreq: 0.71,
		yPhase: 0
	},
	{
		color: BOT_COLORS[1],
		id: VisitorId.make('server-beta'),
		name: 'Beta · bot',
		xFreq: 0.83,
		xPhase: Math.PI,
		yFreq: 0.53,
		yPhase: Math.PI / 2
	}
] as const

// Both bots wander around the room's centre on the room's own clock while anyone is present.
function sceneAt(visitors: Visitors, seconds: number) {
	return {
		bots: Array.isReadonlyArrayEmpty(visitors)
			? Array.empty<Visitor>()
			: Array.map(SERVER_BOTS, bot =>
					Visitor.make({
						color: bot.color,
						github: false,
						id: bot.id,
						name: bot.name,
						x: 0.5 + 0.4 * Math.sin(seconds * bot.xFreq + bot.xPhase),
						y: 0.5 + 0.4 * Math.cos(seconds * bot.yFreq + bot.yPhase)
					})
				),
		visitors
	} satisfies {bots: Visitors; visitors: Visitors}
}

function identity(session: Guest) {
	const github = Option.flatMap(session.user, user =>
		Option.isSome(String.match(user.id, /^github:[1-9]\d*$/u))
			? Schema.decodeOption(GitHubLogin)(user.name)
			: Option.none()
	)
	return {
		github: Option.isSome(github),
		// The owner is whoever Gateway names admin: a GITHUB_ADMINS account, signed in with GitHub or over a GitHub tailnet login.
		isOwner: Option.exists(session.user, Struct.get('admin')),
		key: Option.match(session.user, {onNone: () => `guest:${session.id}`, onSome: user => `account:${user.id}`}),
		name: Option.getOrElse(github, () => `Guest-${String.slice(session.id, 0, 6)}`)
	}
}

type Socket = {
	connection: number
	counted: MutableRef.MutableRef<boolean>
	due: Option.Option<DateTime.Utc>
	point: MutableRef.MutableRef<{color: Color; x: number; y: number}>
	verified: boolean
}

export class Presence extends Context.Service<
	Presence,
	{
		// Something about a visit changed: a visit began to count, reported or ended.
		readonly changes: Stream.Stream<void>
		readonly join: (
			payload: JoinVisitor,
			connection: number,
			sessions: Stream.Stream<Guest>
		) => Stream.Stream<Scene, PresenceError>
		readonly move: (payload: MoveVisitor, connection: number) => Effect.Effect<void, PresenceError>
		readonly report: (payload: VisitReport, connection: number) => Effect.Effect<void, PresenceError>
		// Visits as they can be told now: each counted visit, present or just ended, and the hours with their tallies.
		readonly seen: Effect.Effect<ReturnType<typeof VisitLog.told>>
		readonly visits: Stream.Stream<void>
	}
>()('@deslop/portfolio/presence/server/Presence') {
	static readonly layer = Layer.effect(
		this,
		// Visitor state should not outlive the running room.
		Effect.gen(function* () {
			// Only the first meaningful move per live cursor signals a visit. Neither keys nor coordinates enter the queue.
			const silent = MutableHashSet.empty<VisitorId>()
			const visits = yield* Queue.sliding<void>(1)
			const visitChanges = yield* Queue.sliding<void>(1)
			const log = MutableRef.make(NO_VISITS)
			const random = yield* SecureRandom.SecureRandom
			// At most 128 visitors and 256 joined sockets; each socket owns one cursor identity and its own move budget.
			const connections = MutableHashMap.empty<number, {id: VisitorId; socket: Socket}>()
			// One cursor per signed-in account or guest session; a visitor remains until its last tab or device closes.
			const room = yield* SubscriptionRef.make<{
				guests: Record<string, {id: VisitorId; tabs: number}>
				visitors: Visitors
			}>({guests: {}, visitors: []})
			// What every joined socket reads: the room at most once per 50 ms, however many cursors changed in between.
			const published = yield* SubscriptionRef.make<{bots: Visitors; visitors: Visitors}>({bots: [], visitors: []})
			// The bots follow the clock, not the cursor: a room with visitors publishes their new positions every 50 ms whether or not anyone moves. An empty room stops the clock.
			yield* Stream.merge(
				SubscriptionRef.changes(room).pipe(
					Stream.map(scene => scene.visitors),
					// A second tab of a present guest changes no cursor.
					Stream.changesWith((previous, next) => previous === next)
				),
				Stream.fromSchedule(Schedule.spaced(MOVE_SPACING)).pipe(
					Stream.mapEffect(() => Effect.map(SubscriptionRef.get(room), scene => scene.visitors)),
					Stream.filter(Array.isReadonlyArrayNonEmpty)
				)
			).pipe(
				Stream.buffer({capacity: 1, strategy: 'sliding'}),
				Stream.throttle({cost: Function.constant(1), duration: '50 millis', units: 1}),
				Stream.mapEffect(visitors =>
					Effect.map(DateTime.now, now => sceneAt(visitors, DateTime.toEpochMillis(now) / 1000))
				),
				Stream.runForEach(scene => SubscriptionRef.set(published, scene)),
				Effect.forkScoped
			)

			// The joined socket's cursor, once its budget allows another move.
			const admit = Effect.fnUntraced(function* (connection: number) {
				const joined = Option.getOrUndefined(MutableHashMap.get(connections, connection))
				if (Predicate.isUndefined(joined)) return yield* PresenceError.make({message: 'Join the room first'})
				const now = yield* DateTime.now
				const due = Option.getOrElse(joined.socket.due, () => now)
				if (DateTime.isLessThan(now, DateTime.subtractDuration(due, MOVE_SPACING))) {
					return yield* PresenceError.make({message: 'Cursor changes are arriving too fast'})
				}
				joined.socket.due = Option.some(pipe(due, DateTime.max(now), DateTime.addDuration(MOVE_SPACING)))
				return joined
			})

			const enter = Effect.fnUntraced(function* (socket: Socket, person: ReturnType<typeof identity>) {
				const now = yield* DateTime.now
				const connection = socket.connection
				const point = MutableRef.get(socket.point)
				const key = person.key
				// 48 random bits: unique among 128 visitors and unrelated to the key.
				const fresh = VisitorId.make(`v-${pipe(yield* random.uuidV4(), String.replace('-', ''), String.slice(0, 12))}`)

				const joined = yield* Effect.acquireRelease(
					SubscriptionRef.modify(room, scene => {
						const guest = Record.get(scene.guests, key)
						if (
							MutableHashMap.has(connections, connection) ||
							MutableHashMap.size(connections) >= 256 ||
							(Option.isNone(guest) && scene.visitors.length >= ROOM_SIZE)
						) {
							return [Option.none(), scene]
						}
						const id = Option.match(guest, {onNone: () => fresh, onSome: present => present.id})
						if (person.isOwner || MutableRef.get(socket.counted)) MutableHashSet.add(silent, id)
						MutableRef.update(log, VisitLog.enter(id, now, {quiet: person.isOwner}))
						MutableHashMap.set(connections, connection, {id, socket})
						return [
							Option.some(id),
							{
								...scene,
								guests: {
									...scene.guests,
									[key]: {
										id,
										tabs: Option.match(guest, {
											onNone: Function.constant(1),
											onSome: present => Number.increment(present.tabs)
										})
									}
								},
								visitors: Option.isNone(guest)
									? Array.append(
											scene.visitors,
											Visitor.make({
												...point,
												color: availableColor(scene.visitors, point.color),
												github: person.github,
												id,
												name: person.name
											})
										)
									: scene.visitors
							}
						]
					}),
					Option.match({
						onNone: () => Effect.void,
						onSome: leaving =>
							SubscriptionRef.update(room, scene => {
								MutableRef.set(
									socket.point,
									pipe(
										Array.findFirst(scene.visitors, Visitor.withId(leaving)),
										Option.getOrElse(Function.constant(point)),
										Struct.pick(['color', 'x', 'y'])
									)
								)
								MutableRef.set(socket.counted, MutableHashSet.has(silent, leaving))
								MutableHashMap.remove(connections, connection)
								const guest = Option.getOrUndefined(Record.get(scene.guests, key))
								if (Predicate.isUndefined(guest)) return scene
								if (guest.tabs > 1) {
									return {...scene, guests: {...scene.guests, [key]: {id: leaving, tabs: Number.decrement(guest.tabs)}}}
								}
								MutableHashSet.remove(silent, leaving)
								MutableRef.update(log, VisitLog.leave(leaving))
								Queue.offerUnsafe(visitChanges, undefined)
								const visitors = Array.filter(scene.visitors, Predicate.not(Visitor.withId(leaving)))
								return {guests: Record.remove(scene.guests, key), visitors}
							})
					})
				)
				if (Option.isNone(joined)) {
					return yield* PresenceError.make({message: 'Room capacity reached or connection already joined'})
				}
				const own = joined.value
				// Seed the socket from the room while the throttled publication catches up.
				const bots = (yield* SubscriptionRef.get(published)).bots
				const visitors = (yield* SubscriptionRef.get(room)).visitors
				const initial = Scene.make({bots, own, visitors})
				const changes = SubscriptionRef.changes(published).pipe(
					Stream.filter(scene => Array.some(scene.visitors, Visitor.withId(own))),
					Stream.map(scene => Scene.make({...scene, own}))
				)
				return Stream.succeed(initial).pipe(Stream.concat(changes), Stream.buffer({capacity: 1, strategy: 'sliding'}))
			})
			return Presence.of({
				changes: Stream.fromQueue(visitChanges),
				join: (payload, connection, sessions) =>
					Stream.suspend(() => {
						// Gateway can change the label or the room key, but it doesn't start a new visit.
						const socket: Socket = {
							connection,
							counted: MutableRef.make(false),
							due: Option.none(),
							point: MutableRef.make({
								color: payload.color,
								...pipe(payload.at, Option.getOrElse(Function.constant({x: 0.5, y: 0.5})), Struct.pick(['x', 'y']))
							}),
							verified: false
						}
						return sessions.pipe(
							Stream.map(session => {
								socket.verified = session.authAvailable
								return identity(session)
							}),
							Stream.changesWith((a, b) => a.key === b.key && a.name === b.name && a.isOwner === b.isOwner),
							Stream.switchMap(person => Stream.unwrap(enter(socket, person))),
							Stream.withSpan('Presence.join', {sampled: false})
						)
					}),
				// Anyone may send 20 moves a second per socket, so both presence spans stay unsampled.
				move: Effect.fn('Presence.move', {sampled: false})(function* (payload, connection) {
					const joined = yield* admit(connection)
					const id = joined.id
					yield* SubscriptionRef.updateSome(room, scene => {
						const index = Option.getOrUndefined(Array.findFirstIndex(scene.visitors, Visitor.withId(id)))
						if (Predicate.isUndefined(index)) return Option.none()
						const visitor = Option.getOrUndefined(Array.get(scene.visitors, index))
						if (Predicate.isUndefined(visitor) || !MoveVisitor.isMeaningful(visitor, payload)) return Option.none()
						const visitors = Option.getOrUndefined(
							Array.replace(scene.visitors, index, Visitor.moved(visitor, payload))
						)
						if (Predicate.isUndefined(visitors)) return Option.none()
						if (joined.socket.verified) MutableRef.update(log, VisitLog.human(id))
						if (joined.socket.verified && !MutableHashSet.has(silent, id)) {
							MutableHashSet.add(silent, id)
							Queue.offerUnsafe(visits, undefined)
						}
						return Option.some({...scene, visitors})
					})
				}),
				// Each tab reports what its visit read at most every five seconds; the room keeps it only while the visit lasts.
				report: Effect.fn('Presence.report', {sampled: false})(function* (payload, connection) {
					const joined = Option.getOrUndefined(MutableHashMap.get(connections, connection))
					if (Predicate.isUndefined(joined)) return yield* PresenceError.make({message: 'Join the room first'})
					const next = Option.getOrUndefined(
						VisitLog.report(MutableRef.get(log), joined.id, payload, yield* DateTime.now, joined.socket)
					)
					if (Predicate.isUndefined(next)) {
						return yield* PresenceError.make({message: 'Visit reports are arriving too fast'})
					}
					MutableRef.set(log, next)
					Queue.offerUnsafe(visitChanges, undefined)
				}),
				seen: Effect.map(DateTime.now, now => VisitLog.told(MutableRef.updateAndGet(log, VisitLog.settle(now)))),
				visits: Stream.fromQueue(visits)
			})
		})
	)
}
