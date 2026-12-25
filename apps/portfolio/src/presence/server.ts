import {
	Array,
	Context,
	DateTime,
	Duration,
	Effect,
	Function,
	HashSet,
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

import {Auth, optional} from '@deslop/runtime/server/auth'
import {sharedRead} from '@deslop/runtime/server/shared-read'
import {answered} from '@deslop/runtime/shared/spans'

import {GUEST_COOKIE, ROOM_SIZE, Color, PresenceError, Scene, Visitor, VisitorId} from '#presence/contract.ts'
import type {JoinVisitor, MoveVisitor, Page, Visitors} from '#presence/contract.ts'

// A socket's moves average one per 50 ms, 20 a second; one may arrive a whole spacing early, since the network bunches the browser's evenly throttled moves.
const MOVE_SPACING = Duration.millis(50)

type Guest = {readonly id: VisitorId; readonly isOwner: boolean}

// Who holds a socket, the page it shows and when its next move is due.
type Socket = {due: DateTime.Utc; readonly guest: Guest; readonly page: Page}

function availableColor(visitors: Visitors, preferred: Color) {
	const used = HashSet.fromIterable(Array.map(visitors, Struct.get('color')))
	if (!HashSet.has(used, preferred)) return preferred
	// The palette covers the whole room, and capacity is checked before joining.
	return pipe(
		Color.literals,
		Array.findFirst(candidate => !HashSet.has(used, candidate)),
		Option.getOrElse(Function.constant(preferred))
	)
}

// The room as this visitor's open tabs leave it: drawn on the profile while one shows it, and gone with the last. The owner's tabs count for nobody.
function settled(sockets: MutableHashMap.MutableHashMap<number, Socket>, id: VisitorId) {
	return (visitors: Visitors) => {
		const tabs = Array.filter(MutableHashMap.values(sockets), tab => tab.guest.id === id && !tab.guest.isOwner)
		if (Array.isArrayEmpty(tabs)) return Array.filter(visitors, Predicate.not(Visitor.withId(id)))
		const onProfile = Array.some(tabs, tab => tab.page === 'profile')
		return Array.map(visitors, visitor =>
			visitor.id === id ? Visitor.make(Struct.assign(visitor, {onProfile})) : visitor
		)
	}
}

export class Guests extends Context.Service<Guests>()('@deslop/portfolio/presence/server/Guests', {
	make: Effect.gen(function* () {
		const auth = yield* Auth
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
				// Gateway names the owner and nobody else. Joins asking together share one answer, so a flood of them asks it once.
				const owner = yield* optional(auth.account(headers)).pipe(Effect.timeout('2 seconds'), Effect.option)
				return {id: VisitorId.make(String.slice(alias, 0, 12)), isOwner: Option.isSome(Option.flatten(owner))}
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
		// Tells every socket together, at most once per 50 ms however many cursors changed in between, to read the room again. Nothing moves on its own, so a still room tells nothing.
		const changed = yield* SubscriptionRef.changes(room).pipe(
			Stream.buffer({capacity: 1, strategy: 'sliding'}),
			Stream.throttle({cost: Function.constant(1), duration: '50 millis', units: 1}),
			sharedRead
		)

		const enter = Effect.fnUntraced(function* (payload: JoinVisitor, connection: number, guest: Guest) {
			yield* Effect.acquireRelease(
				SubscriptionRef.updateEffect(room, visitors => {
					const isNew = !guest.isOwner && !Array.some(visitors, Visitor.withId(guest.id))
					if (
						MutableHashMap.has(sockets, connection) ||
						MutableHashMap.size(sockets) >= 256 ||
						(isNew && visitors.length >= ROOM_SIZE)
					) {
						return Effect.fail(
							answered(PresenceError.make({message: 'Room capacity reached or connection already joined'}))
						)
					}
					MutableHashMap.set(sockets, connection, {due: DateTime.makeUnsafe(0), guest, page: payload.page})
					if (!isNew) return Effect.succeed(settled(sockets, guest.id)(visitors))
					return Effect.succeed(
						Array.append(
							visitors,
							Visitor.make({
								...pipe(payload.at, Option.getOrElse(Function.constant({x: 0.5, y: 0.5})), Struct.pick(['x', 'y'])),
								color: availableColor(visitors, payload.color),
								id: guest.id,
								name: `Guest-${String.slice(guest.id, 0, 6)}`,
								onProfile: payload.page === 'profile'
							})
						)
					)
				}),
				() => {
					MutableHashMap.remove(sockets, connection)
					return SubscriptionRef.update(room, settled(sockets, guest.id))
				}
			)
			return changed.pipe(
				Stream.mapEffect(() => SubscriptionRef.get(room)),
				// Neither a move to the same place nor the owner coming and going is told to anyone.
				Stream.changes,
				Stream.map(visitors => Scene.make({own: guest.id, visitors}))
			)
		})
		return {
			join: (payload: JoinVisitor, connection: number, guest: Effect.Effect<Guest>) =>
				Stream.unwrap(Effect.flatMap(guest, found => enter(payload, connection, found))),
			// Anyone may send 20 moves a second per socket, so the span stays unsampled.
			move: Effect.fn('Presence.move', {sampled: false})(function* (to: MoveVisitor, connection: number) {
				const socket = Option.getOrUndefined(MutableHashMap.get(sockets, connection))
				if (Predicate.isUndefined(socket)) return yield* answered(PresenceError.make({message: 'Join the room first'}))
				const now = yield* DateTime.now
				if (DateTime.isLessThan(now, DateTime.subtractDuration(socket.due, MOVE_SPACING))) {
					return yield* answered(PresenceError.make({message: 'Cursor changes are arriving too fast'}))
				}
				socket.due = pipe(socket.due, DateTime.max(now), DateTime.addDuration(MOVE_SPACING))
				// Nobody sees the owner's cursor, so its moves change nothing anyone reads.
				if (socket.guest.isOwner) return
				yield* SubscriptionRef.update(
					room,
					Array.map(visitor => (visitor.id === socket.guest.id ? Visitor.moved(visitor, to) : visitor))
				)
			})
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
