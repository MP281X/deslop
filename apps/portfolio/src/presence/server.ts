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
	ROOM_SIZE,
	Color,
	Looker,
	Looking,
	MoveVisitor,
	PresenceError,
	Scene,
	Visitor,
	VisitorId
} from '#presence/contract.ts'
import type {JoinVisitor, Page, Visitors, VisitReport} from '#presence/contract.ts'
import {NO_VISITS, VisitLog} from '#presence/visits.ts'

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

// Only GitHub accounts with public login names have a label. Gateway also names tailnet
// logins, the local developer (github:0) and accounts with placeholder display names.
export type GitHubLogin = typeof GitHubLogin.Type
export const GitHubLogin = Schema.String.check(
	Schema.isMaxLength(39),
	Schema.isPattern(/^[a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*$/u)
)

// A socket's moves average one per 50 ms, 20 a second; one may arrive a whole spacing early, since the network bunches the browser's evenly throttled moves.
const MOVE_SPACING = Duration.millis(50)

// A guest's open tabs on each page.
type Tabs = Record<Page, number>

// The pages a guest's tabs show, as their cursor names them.
function pagesOf(tabs: Tabs) {
	return {onCv: tabs.cv > 0, onProfile: tabs.profile > 0}
}

// The room's list with one visitor showing the pages their tabs now show; the same list when nothing shows differently.
function repaged(visitors: Visitors, id: VisitorId, tabs: Tabs) {
	const pages = pagesOf(tabs)
	return pipe(
		Array.findFirstIndex(visitors, Visitor.withId(id)),
		Option.flatMap(index =>
			pipe(
				Array.get(visitors, index),
				Option.filter(visitor => visitor.onCv !== pages.onCv || visitor.onProfile !== pages.onProfile),
				Option.flatMap(visitor => Array.replace(visitors, index, Visitor.make(Struct.assign(visitor, pages))))
			)
		),
		Option.getOrElse(() => visitors)
	)
}

// What a list of visitors says of who is looking: names and pages, one key per visitor, so a move alone changes nothing.
function lookingKey(visitors: Visitors) {
	return pipe(
		visitors,
		Array.map(visitor => `${visitor.id}:${visitor.name}:${visitor.onCv}:${visitor.onProfile}`),
		Array.join('|')
	)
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
	page: Page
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
		// Who is looking now, the owner never among them, whenever a visitor comes, goes or changes page.
		readonly looking: Stream.Stream<Looking>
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
						const before = Option.match(guest, {
							onNone: () => ({cv: 0, profile: 0}) satisfies Tabs,
							onSome: present => present.tabs
						})
						const tabs = {...before, [socket.page]: Number.increment(before[socket.page])}
						if (person.isOwner) MutableHashSet.add(owners, id)
						else MutableHashSet.remove(owners, id)
						if (person.isOwner || MutableRef.get(socket.counted)) MutableHashSet.add(silent, id)
						MutableRef.update(log, VisitLog.enter(id, now, {quiet: person.isOwner}))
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
												github: person.github,
												id,
												name: person.name,
												...pagesOf(tabs)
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
								MutableRef.set(socket.counted, MutableHashSet.has(silent, leaving))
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
				const visitors = (yield* SubscriptionRef.get(room)).visitors
				const initial = Scene.make({own, visitors: visible(visitors)})
				const changes = SubscriptionRef.changes(published).pipe(
					Stream.filter(Array.some(Visitor.withId(own))),
					Stream.map(next => Scene.make({own, visitors: visible(next)}))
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
							page: payload.page,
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
				looking: SubscriptionRef.changes(published).pipe(
					Stream.map(visible),
					Stream.changesWith((previous, next) => lookingKey(previous) === lookingKey(next)),
					Stream.map(visitors =>
						Looking.make({
							visitors: Array.map(visitors, visitor =>
								Looker.make(Struct.pick(visitor, ['github', 'id', 'name', 'onCv', 'onProfile']))
							)
						})
					)
				),
				// Anyone may send 20 moves a second per socket, so both presence spans stay unsampled.
				move: Effect.fn('Presence.move', {sampled: false})(function* (payload, connection) {
					const joined = yield* admit(connection)
					const id = joined.id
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
