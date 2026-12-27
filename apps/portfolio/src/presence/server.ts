import {
	Array,
	Context,
	DateTime,
	Duration,
	Effect,
	Function,
	Layer,
	MutableHashMap,
	Option,
	Predicate,
	Stream,
	String,
	Struct,
	SubscriptionRef,
	pipe
} from 'effect'

import {Mac, SecureRandom} from 'effect/crypto'
import {Hex} from 'effect/encoding'
import type {Headers} from 'effect/http'
import {Cookies} from 'effect/http'

import {sharedRead} from '@deslop/runtime/server/shared-read'
import {answered} from '@deslop/runtime/shared/spans'

import {GUEST_COOKIE, PACE, ROOM_SIZE, Color, PresenceError, Scene, Visitor, VisitorId} from '#presence/contract.ts'
import type {JoinVisitor, MoveVisitor, Visitors} from '#presence/contract.ts'

// A socket's moves average one per spacing. The network may bunch every move underway.
const MOVE_SLACK = Duration.times(PACE.spacing, PACE.underway)

// Who holds a socket, whether its page has a cursor and when its next move is due.
type Socket = {due: DateTime.Utc; readonly guest: VisitorId; isDrawn: boolean}

// The room as this visitor's open tabs leave it: drawn while one has a cursor, and gone with the last.
function settled(
	sockets: MutableHashMap.MutableHashMap<number, Socket>,
	id: VisitorId,
	at = Option.none<MoveVisitor>()
) {
	return (visitors: Visitors) => {
		const tabs = Array.filter(MutableHashMap.values(sockets), tab => tab.guest === id)
		if (Array.isArrayEmpty(tabs)) return Array.filter(visitors, Predicate.not(Visitor.withId(id)))
		const isDrawn = Array.some(tabs, Struct.get('isDrawn'))
		const point = Option.getOrUndefined(at)
		return Array.map(visitors, visitor =>
			visitor.id === id
				? Visitor.make(Struct.assign(visitor, {isDrawn, x: point?.x ?? visitor.x, y: point?.y ?? visitor.y}))
				: visitor
		)
	}
}

export class Guests extends Context.Service<Guests>()('@deslop/portfolio/presence/server/Guests', {
	make: Effect.gen(function* () {
		const random = yield* SecureRandom.SecureRandom
		const mac = yield* Mac.Mac
		const key = yield* mac.generateKey(Mac.hmacSha256)
		return {
			// Every tab of a browser sends one cookie, and one blocking cookies is a guest per connection. The room sees a keyed fingerprint, so even a custom client cannot pick its alias.
			who: Effect.fn('Guests.who', {sampled: false})(function* (headers: Headers.Headers) {
				const cookie = Cookies.parseHeader(headers['cookie'] ?? '')[GUEST_COOKIE] ?? (yield* random.uuidV4())
				const alias = yield* mac.sign(key, new TextEncoder().encode(cookie)).pipe(
					Effect.map(Hex.encode),
					Effect.catchTag('CryptoError', () => random.uuidV4())
				)
				return VisitorId.make(String.slice(alias, 0, 12))
			})
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}

export class Presence extends Context.Service<Presence>()('@deslop/portfolio/presence/server/Presence', {
	// Visitor state should not outlive the running room.
	make: Effect.gen(function* () {
		// At most 128 visitors and 256 joined sockets, each with a move budget of its own; a visitor remains until their last tab closes.
		const sockets = MutableHashMap.empty<number, Socket>()
		const room = yield* SubscriptionRef.make<Visitors>([])
		// Tells every socket together, at most once per spacing however many cursors changed in between, to read the room again. Nothing moves on its own, so a still room tells nothing.
		const changed = yield* SubscriptionRef.changes(room).pipe(
			Stream.buffer({capacity: 1, strategy: 'sliding'}),
			Stream.throttle({cost: Function.constant(1), duration: PACE.spacing, units: 1}),
			sharedRead
		)

		const enter = Effect.fnUntraced(function* (payload: JoinVisitor, connection: number, guest: VisitorId) {
			yield* Effect.acquireRelease(
				SubscriptionRef.updateEffect(room, visitors => {
					const isNew = !Array.some(visitors, Visitor.withId(guest))
					if (
						MutableHashMap.has(sockets, connection) ||
						MutableHashMap.size(sockets) >= 256 ||
						(isNew && visitors.length >= ROOM_SIZE)
					) {
						return Effect.fail(
							answered(PresenceError.make({message: 'Room capacity reached or connection already joined'}))
						)
					}
					const isDrawn = Option.isSome(payload.at)
					MutableHashMap.set(sockets, connection, {due: DateTime.makeUnsafe(0), guest, isDrawn})
					if (!isNew) return Effect.succeed(settled(sockets, guest, payload.at)(visitors))
					return Effect.succeed(
						Array.append(
							visitors,
							Visitor.make({
								...pipe(payload.at, Option.getOrElse(Function.constant({x: 0.5, y: 0.5})), Struct.pick(['x', 'y'])),
								// The palette covers the whole room, and capacity is checked above.
								color: pipe(
									[payload.color, ...Color.literals],
									Array.difference(Array.map(visitors, Struct.get('color'))),
									Array.head,
									Option.getOrElse(Function.constant(payload.color))
								),
								id: guest,
								isDrawn,
								name: `Guest-${String.slice(guest, 0, 6)}`
							})
						)
					)
				}),
				() => {
					MutableHashMap.remove(sockets, connection)
					return SubscriptionRef.update(room, settled(sockets, guest))
				}
			)
			if (!payload.watch) return Stream.never
			return changed.pipe(
				Stream.mapEffect(() => SubscriptionRef.get(room)),
				// A move to the same place is told to nobody.
				Stream.changes,
				Stream.map(visitors => Scene.make({own: guest, visitors}))
			)
		})
		return {
			join: (payload: JoinVisitor, connection: number, guest: Effect.Effect<VisitorId>) =>
				Stream.unwrap(Effect.flatMap(guest, found => enter(payload, connection, found))),
			// Anyone may send 30 moves a second per socket, so the span stays unsampled.
			move: Effect.fn('Presence.move', {sampled: false})(function* (to: MoveVisitor, connection: number) {
				const socket = Option.getOrUndefined(MutableHashMap.get(sockets, connection))
				if (Predicate.isUndefined(socket)) return yield* answered(PresenceError.make({message: 'Join the room first'}))
				const now = yield* DateTime.now
				if (DateTime.isLessThan(now, DateTime.subtractDuration(socket.due, MOVE_SLACK))) {
					return yield* answered(PresenceError.make({message: 'Cursor changes are arriving too fast'}))
				}
				socket.isDrawn = true
				socket.due = pipe(socket.due, DateTime.max(now), DateTime.addDuration(PACE.spacing))
				yield* SubscriptionRef.update(
					room,
					Array.map(visitor =>
						visitor.id === socket.guest
							? Visitor.make(Struct.assign(visitor, {isDrawn: true, x: to.x, y: to.y}))
							: visitor
					)
				)
			})
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
