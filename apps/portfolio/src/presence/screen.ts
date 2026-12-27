import {Array, Deferred, Effect, Filter, Function, Option, Layer, Random, Schema, Stream, Struct, pipe} from 'effect'

import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {Query, UiRpc, Subscription, UiSchema} from 'effect/ui'

import {liveStream, watchQuery} from '@deslop/runtime/client/live-stream'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import {layerPageProtocol} from '@deslop/runtime/web/client'

import type {Page} from './contract.ts'
import {PACE, PREFERRED, Color, JoinVisitor, MoveVisitor, PresenceRpcs, Scene, Visitor} from './contract.ts'

import {CommitTrail} from '#commits/shared.ts'

// The join's scenes, and from the first of them on every meaningful move of the cursor. A join carries the position it starts at.
export function withMoves<A, E, R, E2, R2>(
	join: Stream.Stream<A, E, R>,
	moves: Stream.Stream<Option.Option<MoveVisitor>>,
	send: (move: MoveVisitor) => Effect.Effect<void, E2, R2>
) {
	return Stream.unwrap(
		Effect.map(Deferred.make<void>(), joined => {
			const sent = moves.pipe(
				Stream.filterMap(Filter.fromPredicateOption(Function.identity)),
				Stream.changesWith((previous, next) => !MoveVisitor.isMeaningful(previous, next)),
				Stream.buffer({capacity: 1, strategy: 'sliding'}),
				// Each move leaves as it is read, and the next waits for its turn unread, so none is stale when it leaves.
				Stream.flatMap(move => Stream.concat(Stream.succeed(move), Stream.fromEffectDrain(Effect.sleep(PACE.spacing)))),
				Stream.mapEffect(
					move => Effect.ignore(send(move), {log: 'Debug', message: 'The cursor move did not reach the room'}),
					{concurrency: PACE.underway, unordered: true}
				)
			)
			return join.pipe(
				Stream.onFirst(() => Deferred.succeed(joined, undefined)),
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
export const ownColorAtom = Atom.make<Color>(
	Array.headNonEmpty(
		Array.rotate(PREFERRED, Math.floor(Random.Random.defaultValue().nextDoubleUnsafe() * PREFERRED.length))
	)
)

// Changes only with this tab's pointer: a tab joining for a guest already present must not move the shared cursor.
export const ownCursorAtom = Atom.keepAlive(Atom.make(Option.none<MoveVisitor>()))

// The page this tab shows: the profile, unless the CV's beacon names its own before it joins, which every join after an outage says again.
const pageAtom = Atom.keepAlive(Atom.make<Page>('profile'))

class Room extends Query.StreamService<Room>()('Portfolio/Room', {
	error: UiRpc.schemas({group: PresenceRpcs, tag: 'presence.join'}).error,
	success: Scene
}) {}

// The room stays joined regardless of motion preferences or tab visibility: the profile with its cursor, the printable CV without one.
const sceneAtom = Atom.keepAlive(
	RpcClient.runtime.atom(get => {
		const join = Effect.map(
			RpcClient,
			call => () =>
				pipe(
					withMoves(
						Stream.suspend(() =>
							call(
								'presence.join',
								JoinVisitor.make({at: get.once(ownCursorAtom), color: get.once(ownColorAtom), page: get.once(pageAtom)})
							)
						),
						AtomRegistry.toStream(get.registry, ownCursorAtom),
						cursor => call('presence.move', cursor)
					),
					UiRpc.wrapStream,
					liveStream(Room.peek({}))
				)
		)
		return watchQuery(Room.changes({}), Room.invalidate({}), Function.constFalse).pipe(
			Stream.provide(Layer.merge(Query.layer(), Room.toLayer(join))),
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
	})
)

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
// oxlint-disable-next-line @deslop/lint/schema-class -- an Effect UI model is a plain struct that $.evolve copies field by field.
export const PresenceModel = Schema.Struct({
	color: Color,
	commits: Schema.Array(CommitTrail),
	roster: Schema.Option(Schema.Array(Person))
})

type PresenceMessage = typeof PresenceMessage.Type
export const PresenceMessage = UiSchema.TaggedEnum({
	ColorChanged: {color: Color},
	CommitsChanged: {commits: Schema.Array(CommitTrail)},
	RosterChanged: {roster: Schema.Option(Schema.Array(Person))}
})

export function initialPresence(): PresenceModel {
	return {color: PREFERRED[0], commits: [], roster: Option.none()}
}

export function presenceSubscriptions() {
	return [
		Subscription.make(
			'presence',
			Stream.unwrap(
				Effect.map(AtomRegistry.AtomRegistry, registry =>
					Stream.mergeAll<PresenceMessage, never, never>(
						[
							AtomRegistry.toStream(registry, roomAtom).pipe(
								// A visitor who left and came back keeps their id but maybe not their colour. Skip the room’s position updates before allocating rows.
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
								Stream.map(Option.map(Person.roster)),
								Stream.map(roster => PresenceMessage.RosterChanged({roster}))
							),
							pipe(
								registry,
								AtomRegistry.toStream(ownColorAtom),
								Stream.map(color => PresenceMessage.ColorChanged({color}))
							)
						],
						{concurrency: 'unbounded'}
					)
				)
			)
		)
	]
}

// The printable CV's only presence: it joins the room without a cursor, so the profile names its reader among the visitors. It draws nothing.
export const beacon = AtomRegistry.AtomRegistry.pipe(
	Effect.map(registry =>
		Stream.suspend(() => {
			registry.set(pageAtom, 'cv')
			return Stream.drain(AtomRegistry.toStream(registry, sceneAtom))
		})
	),
	Stream.unwrap
)
