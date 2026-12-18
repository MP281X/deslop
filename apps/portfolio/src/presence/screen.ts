import {
	Array,
	Cause,
	Deferred,
	Effect,
	Filter,
	Function,
	Option,
	Predicate,
	Random,
	Ref,
	Schema,
	Stream,
	Struct,
	pipe
} from 'effect'

import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Subscription, UiSchema} from 'effect/ui'

import {keepValueThroughOutages, reconnectOnDrop} from '@deslop/runtime/client/live-stream'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import {layerGuestPageProtocol} from '@deslop/runtime/web/client'

import type {Page, VisitReport} from './contract.ts'
import {PREFERRED, Color, JoinVisitor, MoveVisitor, PresenceError, PresenceRpcs, Scene, Visitor} from './contract.ts'

// Each join owns its sender. Only a meaningful move from the last acknowledged position can start it again.
export const cursorPublisher = Effect.fn('Presence.cursorPublisher')(function* (
	moves: Stream.Stream<Option.Option<MoveVisitor>>
) {
	const published = yield* Ref.make<Option.Option<MoveVisitor>>(Option.none())
	return function withMoves<A, E, R, E2, R2>(
		join: Stream.Stream<A, E, R>,
		send: (move: MoveVisitor) => Effect.Effect<void, E2, R2>
	) {
		return Stream.unwrap(
			Effect.gen(function* () {
				const joined = yield* Deferred.make<void>()
				const last = Option.getOrUndefined(yield* Ref.get(published))
				const pending = moves.pipe(
					Stream.filterMap(Filter.fromPredicateOption(Function.identity)),
					Stream.dropWhile(move => Predicate.isNotUndefined(last) && !MoveVisitor.isMeaningful(last, move)),
					Stream.changesWith((previous, next) => !MoveVisitor.isMeaningful(previous, next)),
					Stream.buffer({capacity: 1, strategy: 'sliding'}),
					Stream.throttle({cost: Array.length, duration: '50 millis', units: 1}),
					Stream.tap(move =>
						send(move).pipe(
							Effect.andThen(Ref.set(published, Option.some(move))),
							Effect.ignore({log: 'Debug', message: 'The cursor move did not reach the room'})
						)
					)
				)
				return join.pipe(
					Stream.onFirst(() => Deferred.succeed(joined, undefined)),
					Stream.drainFork(
						joined.pipe(
							Deferred.await,
							Stream.fromEffect,
							Stream.flatMap(() => pending)
						)
					)
				)
			})
		)
	}
})

class RpcClient extends AtomRpc.Service<RpcClient>()('@deslop/portfolio/presence/screen/RpcClient', {
	group: PresenceRpcs.middleware(RpcStream),
	protocol: layerGuestPageProtocol
}) {}

// The guest's colour; the joined scene overwrites the tab's random pick, so tabs and devices of the same visitor share it.
const ownColorAtom = Atom.make<Color>(
	Array.headNonEmpty(
		Array.rotate(PREFERRED, Math.floor(Random.Random.defaultValue().nextDoubleUnsafe() * PREFERRED.length))
	)
)

// Changes only with this tab's pointer: a tab joining for a guest already present must not move the shared cursor.
const ownCursorAtom = Atom.make(Option.none<MoveVisitor>())

// The visit's latest own report, which the page reads every few seconds.
const ownVisitAtom = Atom.make(Option.none<VisitReport>())

// Sends each report to the room it joined; a report before the join, or one too soon, is simply dropped.
const visitReportAtom = RpcClient.runtime.atom(get =>
	Stream.unwrap(
		Effect.map(RpcClient, call =>
			AtomRegistry.toStream(get.registry, ownVisitAtom).pipe(
				Stream.filterMap(Filter.fromPredicateOption(Function.identity)),
				Stream.mapEffect(report =>
					Effect.ignore(call('presence.report', report), {
						log: 'Debug',
						message: 'The visit report did not reach the room'
					})
				)
			)
		)
	)
)

// The page this tab shows: the profile, unless the CV's beacon names its own before it joins.
const pageAtom = Atom.make<Page>('profile')

// The room stays joined regardless of motion preferences or tab visibility: the profile with its cursor, the printable CV without one.
const sceneAtom = Atom.keepAlive(
	RpcClient.runtime.atom(get =>
		Stream.unwrap(
			Effect.gen(function* () {
				const call = yield* RpcClient
				const withMoves = yield* cursorPublisher(AtomRegistry.toStream(get.registry, ownCursorAtom))

				// A dropped socket can rejoin, but retrying an unreadable scene will not repair it.
				return keepValueThroughOutages(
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
							cursor => call('presence.move', cursor)
						),
						scene => {
							for (const visitor of scene.visitors) {
								if (visitor.id === scene.own && visitor.color !== get.once(ownColorAtom)) {
									get.set(ownColorAtom, visitor.color)
									break
								}
							}
							return scene
						}
					),
					reconnectOnDrop
				)
			})
		)
	)
)

export class Viewport extends Schema.Class<Viewport, {readonly brand: unique symbol}>('portfolio/Viewport')({
	height: Schema.Finite,
	width: Schema.Finite
}) {}
// Roster updates ignore pointer coordinates.
class Person extends Schema.Class<Person, {readonly brand: unique symbol}>('portfolio/Person')(
	Struct.pick(Visitor.fields, ['color', 'github', 'id', 'name'])
) {
	static roster(this: void, scene: Scene) {
		return Array.map(scene.visitors, visitor =>
			Person.make({
				color: visitor.color,
				github: visitor.id !== scene.own && visitor.github,
				id: visitor.id,
				name: visitor.id === scene.own ? 'You' : visitor.name
			})
		)
	}
}
export type RosterRead = typeof RosterRead.Type
export const RosterRead = AsyncResult.Schema({
	error: Schema.Union([PresenceError, RpcClientError.RpcClientError, Schema.declare(Cause.isNoSuchElementError)]),
	success: Schema.Array(Person)
})

// The visitor's own colour, who is looking, where the other cursors are, and the viewport they are drawn in. The visitor's own pointer stays the system's.
export type PresenceModel = typeof PresenceModel.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- an Effect UI model is a plain struct that $.evolve copies field by field.
export const PresenceModel = Schema.Struct({
	color: Color,
	roster: RosterRead,
	scene: Schema.Option(Scene),
	viewport: Viewport
})

export type PresenceMessage = typeof PresenceMessage.Type
export const PresenceMessage = UiSchema.TaggedEnum({
	ColorChanged: {color: Color},
	Resized: {viewport: Viewport},
	RosterChanged: {roster: RosterRead},
	SceneChanged: {scene: Schema.Option(Scene)}
})

// The page's readings, which become the presence's own values here.
export type PresenceHost = {
	readonly pointer: Stream.Stream<typeof MoveVisitor.Encoded>
	readonly resize: Stream.Stream<typeof Viewport.Encoded>
	readonly viewport: () => typeof Viewport.Encoded
	// What the visit has read so far, every few seconds while the page is open.
	readonly visit: Stream.Stream<VisitReport>
}

export function initialPresence(host: PresenceHost): PresenceModel {
	return {
		color: PREFERRED[0],
		roster: AsyncResult.initial(),
		scene: Option.none(),
		viewport: Viewport.make(host.viewport())
	}
}

// What the visit read, sent to the room it joined every few seconds.
function visitReporting(visit: Stream.Stream<VisitReport>) {
	return Stream.unwrap(
		Effect.map(AtomRegistry.AtomRegistry, registry =>
			visit.pipe(
				Stream.tap(report => Effect.sync(() => registry.set(ownVisitAtom, Option.some(report)))),
				Stream.merge(AtomRegistry.toStream(registry, visitReportAtom)),
				Stream.drain
			)
		)
	)
}

export function presenceSubscriptions(host: PresenceHost) {
	return [
		Subscription.make(
			'presence',
			Stream.unwrap(
				Effect.map(AtomRegistry.AtomRegistry, registry => {
					const room = AtomRegistry.toStream(registry, sceneAtom)
					return Stream.mergeAll<PresenceMessage, never, never>(
						[
							room.pipe(
								// A live id keeps its name and colour. Skip the room’s 20 Hz position updates before allocating rows.
								Stream.changesWith(
									(a, b) =>
										AsyncResult.isSuccess(a) &&
										AsyncResult.isSuccess(b) &&
										a.value.own === b.value.own &&
										a.value.visitors.length === b.value.visitors.length &&
										Array.every(a.value.visitors, (visitor, index) => visitor.id === b.value.visitors[index]?.id)
								),
								Stream.map(read => AsyncResult.map(read, Person.roster)),
								Stream.map(roster => PresenceMessage.RosterChanged({roster}))
							),
							Stream.map(room, read =>
								PresenceMessage.SceneChanged({
									scene: AsyncResult.isSuccess(read) ? Option.some(read.value) : Option.none()
								})
							),
							pipe(
								registry,
								AtomRegistry.toStream(ownColorAtom),
								Stream.map(color => PresenceMessage.ColorChanged({color}))
							)
						],
						{concurrency: 'unbounded'}
					)
				})
			)
		),
		Subscription.make(
			'pointer',
			Stream.unwrap(
				Effect.map(AtomRegistry.AtomRegistry, registry =>
					host.pointer.pipe(
						Stream.tap(move => Effect.sync(() => registry.set(ownCursorAtom, Option.some(MoveVisitor.make(move))))),
						Stream.drain
					)
				)
			)
		),
		Subscription.make('visit', visitReporting(host.visit)),
		Subscription.make(
			'resize',
			Stream.map(host.resize, viewport => PresenceMessage.Resized({viewport: Viewport.make(viewport)}))
		)
	]
}

// The printable CV's only presence: it joins the room without a cursor, so the owner counts its reader, and reports what the visit read and whether it printed. It draws nothing.
export function beacon(visit: Stream.Stream<VisitReport>) {
	return AtomRegistry.AtomRegistry.pipe(
		Effect.map(registry =>
			Stream.suspend(() => {
				registry.set(pageAtom, 'cv')
				return Stream.drain(AtomRegistry.toStream(registry, sceneAtom))
			})
		),
		Stream.unwrap,
		Stream.merge(visitReporting(visit))
	)
}
