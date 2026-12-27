import {
	Array,
	DateTime,
	Deferred,
	Effect,
	Filter,
	Function,
	Option,
	Layer,
	Random,
	Schema,
	Stream,
	Struct,
	pipe
} from 'effect'

import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {Query, UiRpc, UiSchema} from 'effect/ui'

import {liveStream, watchQuery} from '@deslop/runtime/client/live-stream'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import {layerPageProtocol} from '@deslop/runtime/web/client'

import {PACE, PREFERRED, Color, JoinVisitor, MoveVisitor, PresenceRpcs, Scene, Visitor} from './contract.ts'

import {CommitTrail} from '#commits/shared.ts'

// The latest unsent point, shared by successive attempts to join.
export const ownCursorAtom = Atom.keepAlive(Atom.make(Option.none<MoveVisitor>()))

// The join's scenes, and from the first of them on every meaningful move of the cursor. A join carries the position it starts at.
export function withMoves<A, E, R, E2, R2>(
	registry: AtomRegistry.AtomRegistry,
	join: (at: Option.Option<MoveVisitor>) => Stream.Stream<A, E, R>,
	send: (move: MoveVisitor) => Effect.Effect<void, E2, R2>
) {
	// Forget only a point the room accepted. A failed join leaves it for the next attempt,
	// and a late acknowledgement must never clear a newer move.
	function accepted(point: MoveVisitor) {
		return Effect.sync(() => {
			if (Option.exists(registry.get(ownCursorAtom), current => current === point)) {
				registry.set(ownCursorAtom, Option.none())
			}
		})
	}
	return Stream.unwrap(
		Effect.map(Deferred.make<void>(), joined => {
			const at = registry.get(ownCursorAtom)
			const sent = AtomRegistry.toStream(registry, ownCursorAtom).pipe(
				Stream.filterMap(Filter.fromPredicateOption(Function.identity)),
				Stream.changesWith((previous, next) => !MoveVisitor.isMeaningful(previous, next)),
				Stream.buffer({capacity: 1, strategy: 'sliding'}),
				// Each move leaves as it is read, and the next waits for its turn unread, so none is stale when it leaves.
				Stream.flatMap(move => Stream.concat(Stream.succeed(move), Stream.fromEffectDrain(Effect.sleep(PACE.spacing)))),
				Stream.mapEffect(
					move =>
						send(move).pipe(
							Effect.andThen(accepted(move)),
							Effect.ignore({log: 'Debug', message: 'The cursor move did not reach the room'})
						),
					{concurrency: PACE.underway, unordered: true}
				)
			)
			return join(at).pipe(
				Stream.onFirst(() =>
					pipe(
						at,
						Option.match({onNone: () => Effect.void, onSome: accepted}),
						Effect.andThen(Deferred.succeed(joined, undefined))
					)
				),
				Stream.drainFork(joined.pipe(Deferred.await, Effect.as(sent), Stream.unwrap))
			)
		})
	)
}

// The page's one socket.
class RpcClient extends AtomRpc.Service<RpcClient>()('@deslop/portfolio/presence/screen/RpcClient', {
	group: PresenceRpcs.middleware(RpcStream),
	protocol: layerPageProtocol
}) {}

// The guest's colour; the joined scene overwrites the tab's random pick, so tabs of the same visitor share it.
export const ownColorAtom = Atom.keepAlive(
	Atom.make<Color>(
		Array.headNonEmpty(
			Array.rotate(PREFERRED, Math.floor(Random.Random.defaultValue().nextDoubleUnsafe() * PREFERRED.length))
		)
	)
)

class Room extends Query.StreamService<Room>()('Portfolio/Room', {
	error: UiRpc.schemas({group: PresenceRpcs, tag: 'presence.join'}).error,
	success: Scene
}) {}

// The room stays joined regardless of motion preferences or tab visibility: the profile with its cursor, the printable CV without one.
function scenesFor(get: Atom.AtomContext, options: {readonly watch: boolean}) {
	const subscription = Effect.map(RpcClient, call => {
		function join(at: Option.Option<MoveVisitor>) {
			return call('presence.join', JoinVisitor.make({at, color: get.once(ownColorAtom), watch: options.watch}))
		}
		const scenes = options.watch
			? withMoves(get.registry, join, cursor => call('presence.move', cursor))
			: join(Option.none())
		return () => pipe(scenes, UiRpc.wrapStream, liveStream(Room.peek({})))
	})
	return watchQuery(Room.changes({}), Room.invalidate({}), Function.constFalse).pipe(
		Stream.provide(Layer.merge(Query.layer(), Room.toLayer(subscription))),
		Stream.map(result => {
			if (!AsyncResult.isSuccess(result)) return Option.none<Scene>()
			pipe(
				result.value.visitors,
				Array.findFirst(Visitor.withId(result.value.own)),
				Option.map(own => get.set(ownColorAtom, own.color))
			)
			return Option.some(result.value)
		})
	)
}

const sceneAtom = Atom.keepAlive(RpcClient.runtime.atom(get => scenesFor(get, {watch: true})))

// The room while it answers.
export const roomAtom = Atom.map(sceneAtom, read => Option.flatten(AsyncResult.value(read)))

// Roster updates ignore pointer coordinates.
class Person extends Schema.Class<Person, {readonly brand: unique symbol}>('portfolio/Person')(
	Struct.pick(Visitor.fields, ['color', 'id', 'name'])
) {
	static roster(this: void, scene: Scene) {
		return Array.map(scene.visitors, visitor =>
			Person.make({color: visitor.color, id: visitor.id, name: visitor.id === scene.own ? 'You' : visitor.name})
		)
	}
}

export type PresenceModel = typeof PresenceModel.Type
export const PresenceModel = Schema.Struct({
	color: Color,
	commits: Schema.Array(CommitTrail),
	roster: Schema.Option(Schema.Array(Person)),
	year: Schema.Int
})

export const PresenceMessage = UiSchema.TaggedEnum({
	CommitsChanged: {commits: Schema.Array(CommitTrail)},
	RosterChanged: {color: Color, roster: Schema.Option(Schema.Array(Person))}
})

export function initialPresence(): PresenceModel {
	return {
		color: PREFERRED[0],
		commits: [],
		roster: Option.none(),
		year: DateTime.getPartUtc(DateTime.nowUnsafe(), 'year')
	}
}

export const rosterChanges = AtomRegistry.AtomRegistry.pipe(
	Effect.map(registry =>
		AtomRegistry.toStream(registry, roomAtom).pipe(
			// Position-only changes should not allocate a row for every guest.
			Stream.changesWith(
				Option.makeEquivalence(
					(a: Scene, b: Scene) =>
						a.own === b.own &&
						Array.makeEquivalence<Visitor>((one, other) => one.id === other.id && one.color === other.color)(
							a.visitors,
							b.visitors
						)
				)
			),
			Stream.map(scene =>
				PresenceMessage.RosterChanged({color: registry.get(ownColorAtom), roster: Option.map(scene, Person.roster)})
			)
		)
	),
	Stream.unwrap
)

// The printable CV's only presence: it joins the room without a cursor, so the profile names its reader among the visitors. It draws nothing.
const readerAtom = RpcClient.runtime.atom(get => scenesFor(get, {watch: false}))
export const beacon = AtomRegistry.AtomRegistry.pipe(
	Effect.map(registry => AtomRegistry.toStream(registry, readerAtom)),
	Stream.unwrap,
	Stream.drain
)
