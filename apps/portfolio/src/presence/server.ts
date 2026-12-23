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
	Record,
	Stream,
	String,
	Struct,
	SubscriptionRef,
	pipe
} from 'effect'

import {SecureRandom} from 'effect/crypto'

import type {Guest} from '@deslop/runtime/server/guests'

import {ROOM_SIZE, Color, MoveVisitor, PresenceError, Scene, Visitor, VisitorId} from '#presence/contract.ts'
import type {JoinVisitor, Page, Visitors} from '#presence/contract.ts'

function availableColor(visitors: readonly Visitor[], preferred: Color) {
	const used = HashSet.fromIterable(Array.map(visitors, Struct.get('color')))
	if (!HashSet.has(used, preferred)) return preferred
	// The palette covers the whole room, and capacity is checked before joining.
	return pipe(
		Color.literals,
		Array.findFirst(candidate => !HashSet.has(used, candidate)),
		Option.getOrElse(Function.constant(preferred))
	)
}

// A socket's moves average one per 50 ms, 20 a second; one may arrive a whole spacing early, since the network bunches the browser's evenly throttled moves.
const MOVE_SPACING = Duration.millis(50)

// A guest's open tabs on each page.
type Tabs = Record<Page, number>

// The room's list with one visitor drawn on the profile while one of their tabs shows it; the same list when nothing changes.
function repaged(visitors: Visitors, id: VisitorId, tabs: Tabs) {
	const onProfile = tabs.profile > 0
	return pipe(
		Array.findFirstIndex(visitors, Visitor.withId(id)),
		Option.flatMap(index =>
			pipe(
				Array.get(visitors, index),
				Option.filter(visitor => visitor.onProfile !== onProfile),
				Option.flatMap(visitor => Array.replace(visitors, index, Visitor.make(Struct.assign(visitor, {onProfile}))))
			)
		),
		Option.getOrElse(() => visitors)
	)
}

function identity(session: Guest) {
	return {
		// Gateway names the owner and nobody else.
		isOwner: Option.isSome(session.user),
		key: Option.match(session.user, {onNone: () => `guest:${session.id}`, onSome: user => `account:${user.id}`}),
		name: `Guest-${String.slice(session.id, 0, 6)}`
	}
}

type Socket = {
	connection: number
	due: Option.Option<DateTime.Utc>
	page: Page
	point: MutableRef.MutableRef<{color: Color; x: number; y: number}>
}

export class Presence extends Context.Service<
	Presence,
	{
		readonly join: (
			payload: JoinVisitor,
			connection: number,
			sessions: Stream.Stream<Guest>
		) => Stream.Stream<Scene, PresenceError>
		readonly move: (payload: MoveVisitor, connection: number) => Effect.Effect<void, PresenceError>
	}
>()('@deslop/portfolio/presence/server/Presence') {
	static readonly layer = Layer.effect(
		this,
		// Visitor state should not outlive the running room.
		Effect.gen(function* () {
			const random = yield* SecureRandom.SecureRandom
			// The owner's own cursors: in the room, so their tabs read it, but never shown or counted.
			const owners = MutableHashSet.empty<VisitorId>()
			function visible(visitors: Visitors) {
				return Array.filter(visitors, visitor => !MutableHashSet.has(owners, visitor.id))
			}
			// At most 128 visitors and 256 joined sockets; each socket owns one cursor identity and its own move budget.
			const connections = MutableHashMap.empty<number, {id: VisitorId; socket: Socket}>()
			// One cursor per signed-in account or guest session; a visitor remains until its last tab or device closes.
			const room = yield* SubscriptionRef.make<{
				guests: Record<string, {id: VisitorId; tabs: Tabs}>
				visitors: Visitors
			}>({guests: {}, visitors: []})
			// What every joined socket reads: the room at most once per 50 ms, however many cursors changed in between. Nothing moves on its own, so a still room publishes nothing.
			const published = yield* SubscriptionRef.make<Visitors>([])
			yield* SubscriptionRef.changes(room).pipe(
				Stream.map(scene => scene.visitors),
				// Another tab of a present guest on a page it already shows changes no cursor.
				Stream.changesWith((previous, next) => previous === next),
				Stream.buffer({capacity: 1, strategy: 'sliding'}),
				Stream.throttle({cost: Function.constant(1), duration: '50 millis', units: 1}),
				Stream.runForEach(visitors =>
					Effect.gen(function* () {
						yield* SubscriptionRef.set(published, visitors)
						// An owner who left stays hidden until no reader can still see their cursor.
						const present = (yield* SubscriptionRef.get(room)).visitors
						for (const id of Array.fromIterable(owners)) {
							if (!Array.some(visitors, Visitor.withId(id)) && !Array.some(present, Visitor.withId(id))) {
								MutableHashSet.remove(owners, id)
							}
						}
					})
				),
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
						const before = Option.match(guest, {
							onNone: () => ({cv: 0, profile: 0}) satisfies Tabs,
							onSome: present => present.tabs
						})
						const tabs = {...before, [socket.page]: Number.increment(before[socket.page])}
						if (person.isOwner) MutableHashSet.add(owners, id)
						else MutableHashSet.remove(owners, id)
						MutableHashMap.set(connections, connection, {id, socket})
						return [
							Option.some(id),
							{
								...scene,
								guests: {...scene.guests, [key]: {id, tabs}},
								visitors: Option.isNone(guest)
									? Array.append(
											scene.visitors,
											Visitor.make({
												...point,
												color: availableColor(scene.visitors, point.color),
												id,
												name: person.name,
												onProfile: tabs.profile > 0
											})
										)
									: repaged(scene.visitors, id, tabs)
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
								MutableHashMap.remove(connections, connection)
								const guest = Option.getOrUndefined(Record.get(scene.guests, key))
								if (Predicate.isUndefined(guest)) return scene
								const tabs = {...guest.tabs, [socket.page]: Number.decrement(guest.tabs[socket.page])}
								if (tabs.cv + tabs.profile > 0) {
									return {
										guests: {...scene.guests, [key]: {id: leaving, tabs}},
										visitors: repaged(scene.visitors, leaving, tabs)
									}
								}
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
				const visitors = (yield* SubscriptionRef.get(room)).visitors
				const initial = Scene.make({own, visitors: visible(visitors)})
				const changes = SubscriptionRef.changes(published).pipe(
					Stream.filter(Array.some(Visitor.withId(own))),
					Stream.map(next => Scene.make({own, visitors: visible(next)}))
				)
				return Stream.succeed(initial).pipe(Stream.concat(changes), Stream.buffer({capacity: 1, strategy: 'sliding'}))
			})
			return Presence.of({
				join: (payload, connection, sessions) =>
					Stream.suspend(() => {
						const socket: Socket = {
							connection,
							due: Option.none(),
							page: payload.page,
							point: MutableRef.make({
								color: payload.color,
								...pipe(payload.at, Option.getOrElse(Function.constant({x: 0.5, y: 0.5})), Struct.pick(['x', 'y']))
							})
						}
						return sessions.pipe(
							Stream.map(identity),
							Stream.changesWith((a, b) => a.key === b.key),
							Stream.switchMap(person => Stream.unwrap(enter(socket, person))),
							Stream.withSpan('Presence.join', {sampled: false})
						)
					}),
				// Anyone may send 20 moves a second per socket, so both presence spans stay unsampled.
				move: Effect.fn('Presence.move', {sampled: false})(function* (payload, connection) {
					const id = (yield* admit(connection)).id
					// Nobody sees the owner's cursor, so its moves change nothing anyone reads.
					if (MutableHashSet.has(owners, id)) return
					yield* SubscriptionRef.updateSome(room, scene => {
						const index = Option.getOrUndefined(Array.findFirstIndex(scene.visitors, Visitor.withId(id)))
						if (Predicate.isUndefined(index)) return Option.none()
						const visitor = Option.getOrUndefined(Array.get(scene.visitors, index))
						if (Predicate.isUndefined(visitor) || !MoveVisitor.isMeaningful(visitor, payload)) return Option.none()
						const visitors = Option.getOrUndefined(
							Array.replace(scene.visitors, index, Visitor.moved(visitor, payload))
						)
						if (Predicate.isUndefined(visitors)) return Option.none()
						return Option.some({...scene, visitors})
					})
				})
			})
		})
	)
}
