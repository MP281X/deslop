import {
	Array,
	Cause,
	Clock,
	Deferred,
	Duration,
	Effect,
	Filter,
	Function,
	Option,
	Predicate,
	Random,
	Schema,
	Stream,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Subscription, UiSchema} from 'effect/ui'

import {keepValueThroughOutages} from '@deslop/runtime/client/live-stream'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import {layerPageProtocol} from '@deslop/runtime/web/client'

import type {Page, Scene} from './contract.ts'
import {PREFERRED, Color, JoinVisitor, MoveVisitor, PresenceError, PresenceRpcs, Visitor} from './contract.ts'
import {Drawing, Viewport, appendTrails, frame} from './shared.ts'

import {CommitTrail} from '#commits/shared.ts'
import type {Commits} from '#commits/shared.ts'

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
				Stream.throttle({cost: Array.length, duration: '50 millis', units: 1}),
				Stream.tap(move => Effect.ignore(send(move), {log: 'Debug', message: 'The cursor move did not reach the room'}))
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
const ownColorAtom = Atom.make<Color>(
	Array.headNonEmpty(
		Array.rotate(PREFERRED, Math.floor(Random.Random.defaultValue().nextDoubleUnsafe() * PREFERRED.length))
	)
)

// Changes only with this tab's pointer: a tab joining for a guest already present must not move the shared cursor.
const ownCursorAtom = Atom.keepAlive(Atom.make(Option.none<MoveVisitor>()))

// Lifting a finger ends this trail, but a reconnect still joins at the last position sent to the room.
const contactAtom = Atom.keepAlive(Atom.make(Option.none<MoveVisitor>()))

// The page this tab shows: the profile, unless the CV's beacon names its own before it joins.
const pageAtom = Atom.make<Page>('profile')

// The room stays joined regardless of motion preferences or tab visibility: the profile with its cursor, the printable CV without one.
const sceneAtom = Atom.keepAlive(
	RpcClient.runtime.atom(get =>
		Stream.unwrap(
			Effect.map(RpcClient, call =>
				// A dropped socket can rejoin, but retrying an unreadable scene will not repair it.
				keepValueThroughOutages(
					get,
					Stream.map(
						withMoves(
							Stream.suspend(() =>
								call(
									'presence.join',
									JoinVisitor.make({
										at: get.once(ownCursorAtom),
										color: get.once(ownColorAtom),
										page: get.once(pageAtom)
									})
								)
							),
							AtomRegistry.toStream(get.registry, ownCursorAtom),
							cursor => call('presence.move', cursor)
						),
						scene => {
							const own = Option.getOrUndefined(Array.findFirst(scene.visitors, Visitor.withId(scene.own)))
							if (Predicate.isNotUndefined(own)) get.set(ownColorAtom, own.color)
							return scene
						}
					)
				)
			)
		)
	)
)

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
export const RosterRead = AsyncResult.Schema({
	error: Schema.Union([PresenceError, RpcClientError.RpcClientError, Schema.declare(Cause.isNoSuchElementError)]),
	success: Schema.Array(Person)
})

// The visitor's own colour, the newest commits, who is looking, where the other cursors are, and the viewport they are drawn in.
export type PresenceModel = typeof PresenceModel.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- an Effect UI model is a plain struct that $.evolve copies field by field.
export const PresenceModel = Schema.Struct({
	color: Color,
	commits: Schema.Array(CommitTrail),
	roster: RosterRead,
	scene: Schema.Option(Drawing)
})

type PresenceMessage = typeof PresenceMessage.Type
export const PresenceMessage = UiSchema.TaggedEnum({
	ColorChanged: {color: Color},
	CommitsChanged: {commits: Schema.Array(CommitTrail)},
	RosterChanged: {roster: RosterRead},
	SceneChanged: {scene: Schema.Option(Drawing)}
})

// The page's readings and the apps' newest commits, which become the presence's own values here.
export type PresenceHost = {
	readonly commits: typeof Commits.Type
	readonly motion: Stream.Stream<boolean>
	readonly pointer: Stream.Stream<Option.Option<typeof MoveVisitor.Encoded>>
	readonly resizes: Stream.Stream<unknown>
	readonly viewport: () => typeof Viewport.Encoded
}

export function initialPresence(): PresenceModel {
	return {color: PREFERRED[0], commits: [], roster: AsyncResult.initial(), scene: Option.none()}
}

// Sample the local pointer and the room together. A pause drops every pass and stops the clock without leaving the room.
export function drawings(motion: Stream.Stream<boolean>, frames: Stream.Stream<ReturnType<typeof frame>>) {
	const active = Stream.mapAccum(
		frames,
		() => Option.none<{points: ReturnType<typeof frame>['points']; scene: Drawing}>(),
		(previous, next) => {
			const last = Option.getOrUndefined(
				Option.filter(
					previous,
					prior =>
						prior.scene.viewport.width === next.viewport.width && prior.scene.viewport.height === next.viewport.height
				)
			)
			const trails = appendTrails(last?.scene.trails ?? [], last?.points ?? [], next.points, next.viewport, next.at)
			const scene = Drawing.make({trails, viewport: next.viewport, visitors: next.visitors})
			return Tuple.make(Option.some({points: next.points, scene}), [scene])
		}
	).pipe(
		// A still room draws nothing new, so the page rests until a cursor moves or a trail has faded.
		Stream.changesWith(Drawing.isStill),
		Stream.map(Option.some)
	)
	return motion.pipe(
		Stream.changes,
		Stream.switchMap(enabled => (enabled ? active : Stream.make(Option.none<Drawing>())))
	)
}

// When to draw: 20 times a second from a change until its trail has faded, a second later, and never while nothing changes.
export function drawingTimes(changes: Stream.Stream<unknown>) {
	return changes.pipe(
		// A change while drawing goes on keeps it going for another round.
		Stream.buffer({capacity: 1, strategy: 'sliding'}),
		// A round counts its draws, so however late they come, the last is over a second after the first. The pause keeps the next round's first draw apart from it.
		Stream.flatMap(() =>
			Stream.tick('50 millis').pipe(Stream.take(22), Stream.concat(Stream.fromEffectDrain(Effect.sleep('50 millis'))))
		),
		// A trail fades by a clock nobody can set back.
		Stream.mapEffect(() => Effect.map(Clock.monotonicTimeNanos, nanos => Duration.toMillis(Duration.nanos(nanos))))
	)
}

export function presenceSubscriptions(host: PresenceHost) {
	return [
		Subscription.make(
			'presence',
			Stream.unwrap(
				Effect.map(AtomRegistry.AtomRegistry, registry =>
					Stream.mergeAll<PresenceMessage, never, never>(
						[
							AtomRegistry.toStream(registry, sceneAtom).pipe(
								// A visitor who left and came back keeps their id but maybe not their colour. Skip the room’s 20 Hz position updates before allocating rows.
								Stream.changesWith(
									(a, b) =>
										AsyncResult.isSuccess(a) &&
										AsyncResult.isSuccess(b) &&
										a.value.own === b.value.own &&
										a.value.visitors.length === b.value.visitors.length &&
										Array.every(a.value.visitors, (visitor, index) => {
											const next = b.value.visitors[index]
											return visitor.id === next?.id && visitor.color === next.color
										})
								),
								Stream.map(read => AsyncResult.map(read, Person.roster)),
								Stream.map(roster => PresenceMessage.RosterChanged({roster}))
							),
							Stream.map(
								drawings(
									host.motion,
									AtomRegistry.toStream(registry, sceneAtom).pipe(
										Stream.merge(AtomRegistry.toStream(registry, contactAtom)),
										Stream.merge(host.resizes),
										drawingTimes,
										Stream.map(at => {
											const room = registry.get(sceneAtom)
											return frame(
												AsyncResult.isSuccess(room) ? Option.some(room.value) : Option.none(),
												registry.get(contactAtom),
												registry.get(ownColorAtom),
												at,
												Viewport.make(host.viewport())
											)
										})
									)
								),
								scene => PresenceMessage.SceneChanged({scene})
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
		),
		Subscription.make(
			'pointer',
			Stream.unwrap(
				Effect.map(AtomRegistry.AtomRegistry, registry =>
					host.pointer.pipe(
						Stream.map(Option.map(point => MoveVisitor.make(point))),
						Stream.tap(move =>
							Effect.sync(() => {
								registry.set(contactAtom, move)
								if (Option.isSome(move)) registry.set(ownCursorAtom, move)
							})
						),
						Stream.drain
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
