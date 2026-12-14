import {
	Array,
	Cause,
	Deferred,
	Effect,
	FiberSet,
	Filter,
	Function,
	Option,
	Predicate,
	Random,
	Ref,
	Schema,
	Stream,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {SecureRandom} from 'effect/crypto'
import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Subscription, UiSchema} from 'effect/ui'

import {keepValueThroughOutages, reconnectOnDrop} from '@deslop/runtime/client/live-stream'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import {layerPageProtocol} from '@deslop/runtime/web/client'

import {
	Color,
	GuestKey,
	JoinVisitor,
	MoveVisitor,
	PresenceError,
	PresenceRpcs,
	Scene,
	Visitor,
	Visitors
} from './contract.ts'
import {appendTrails} from './shared.ts'

// Where a tab keeps its guest, and the channel its sibling tabs share it on.
const GUEST = 'portfolio.guest'

// The guest a tab joins as, kept for the tab session and shared with sibling tabs; its name is the one the room accepts.
class Identity extends Schema.Class<Identity, {readonly brand: unique symbol}>('portfolio/Identity')({
	key: GuestKey,
	name: Visitor.fields.name
}) {
	static fresh(this: void) {
		return Identity.make({
			key: GuestKey.make(SecureRandom.uuidV4Unsafe()),
			name: `Guest-${String.slice(SecureRandom.uuidV4Unsafe(), 0, 3)}`
		})
	}

	static readonly json = Schema.fromJsonString(Identity)
}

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
	protocol: layerPageProtocol
}) {}

// A tab without a guest of its own asks the open tabs for theirs, so a new tab joins as the same cursor; none answering in time makes a new guest.
const askedIdentity = Effect.fnUntraced(function* (channel: Option.Option<BroadcastChannel>) {
	if (Option.isNone(channel)) return Option.none<Identity>()
	const open = channel.value
	return yield* Effect.timeoutOption(
		Effect.callback<Identity>(resume => {
			function answered(event: MessageEvent) {
				Option.map(Schema.decodeUnknownOption(Identity)(event.data), identity => resume(Effect.succeed(identity)))
			}
			open.addEventListener('message', answered)
			// oxlint-disable-next-line unicorn/require-post-message-target-origin -- a BroadcastChannel reaches only this origin's tabs.
			open.postMessage('ask')
			return Effect.sync(() => open.removeEventListener('message', answered))
		}),
		'250 millis'
	)
})

// Keep the guest only for the tab session. Storage and cross-tab coordination can both be denied.
const joinGuest = Effect.fnUntraced(function* (channel: Option.Option<BroadcastChannel>) {
	// The guest this tab kept before a reload.
	const identity = yield* pipe(
		Option.liftThrowable(() => sessionStorage.getItem(GUEST))(),
		Option.flatMap(Option.fromNullOr),
		Option.flatMap(Schema.decodeUnknownOption(Identity.json)),
		Option.match({
			onNone: () => Effect.map(askedIdentity(channel), Option.getOrElse(Identity.fresh)),
			onSome: Effect.succeed
		})
	)
	Option.flatMap(
		Schema.encodeOption(Identity.json)(identity),
		Option.liftThrowable(value => sessionStorage.setItem(GUEST, value))
	)
	// The page answers every sibling tab that asks for as long as it is open.
	Option.map(channel, open =>
		open.addEventListener('message', event => {
			// oxlint-disable-next-line unicorn/require-post-message-target-origin -- a BroadcastChannel reaches only this origin's tabs.
			if (event.data === 'ask') open.postMessage(Struct.pick(identity, ['key', 'name']))
		})
	)
	return identity
})

// The first tab must be answering before the next one asks, even when both open together.
const identityAtom = Atom.keepAlive(
	Atom.make(
		Effect.gen(function* () {
			const channel = Option.liftThrowable(() => new BroadcastChannel(GUEST))()
			const open = Option.getOrUndefined(channel)
			if (Predicate.isNotUndefined(open)) yield* Effect.addFinalizer(() => Effect.sync(() => open.close()))
			const run = yield* FiberSet.makeRuntimePromise()
			const join = joinGuest(channel)
			return yield* Effect.tryPromise({
				catch: cause => new Cause.UnknownError(cause, 'Guest lock unavailable'),
				try: signal => navigator.locks.request(GUEST, {signal}, () => run(join))
			}).pipe(Effect.option, Effect.flatMap(Option.match({onNone: () => join, onSome: Effect.succeed})))
		})
	)
)

// The guest's colour; the joined scene overwrites the tab's random pick, so tabs of the same guest share it.
const ownColorAtom = Atom.make(
	Array.headNonEmpty(
		Array.rotate(
			Color.literals,
			Math.floor(Random.Random.defaultValue().nextDoubleUnsafe() * Array.length(Color.literals))
		)
	)
)

// Changes only with this tab's pointer: a tab joining for a guest already present must not move the shared cursor.
const ownCursorAtom = Atom.make(Option.none<MoveVisitor>())

// The room stays joined regardless of motion preferences or tab visibility.
const sceneAtom = Atom.keepAlive(
	RpcClient.runtime.atom(get =>
		Stream.unwrap(
			Effect.gen(function* () {
				const identity = yield* get.result(identityAtom)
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
										key: identity.key,
										name: identity.name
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
export type CountRead = typeof CountRead.Type
export const CountRead = AsyncResult.Schema({
	error: Schema.Union([PresenceError, RpcClientError.RpcClientError, Schema.declare(Cause.isNoSuchElementError)]),
	success: Schema.Int
})

// A scene with the positions its cursors reached before, for as long as this tab joins as the same cursor.
class Drawing extends Schema.Class<Drawing, {readonly brand: unique symbol}>('portfolio/Drawing')({
	...Scene.fields,
	trails: Visitors
}) {
	static next(previous: Option.Option<Drawing>, update: Scene) {
		const last = pipe(
			previous,
			Option.filter(value => value.own === update.own),
			Option.getOrElse(() => ({bots: [], trails: [], visitors: []}))
		)
		return Drawing.make(Struct.assign(update, {trails: appendTrails(last.trails, last, update)}))
	}
}

// Suspending the drawing drops the trail history. Resuming samples just the latest room.
export function drawings(motion: Stream.Stream<boolean>, scenes: Stream.Stream<Option.Option<Scene>>) {
	const active = Stream.mapAccum(
		scenes,
		() => Option.none<Drawing>(),
		(previous, scene) => {
			const next = Option.map(scene, update => Drawing.next(previous, update))
			return Tuple.make(next, [next])
		}
	)
	return motion.pipe(
		Stream.changes,
		Stream.switchMap(enabled => (enabled ? active : Stream.make(Option.none<Drawing>())))
	)
}

// No cursor until this tab's pointer first moves: the system pointer shows until then.
export type PresenceModel = typeof PresenceModel.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- an Effect UI model is a plain struct that $.evolve copies field by field.
export const PresenceModel = Schema.Struct({
	color: Color,
	count: CountRead,
	cursor: Schema.Option(MoveVisitor),
	scene: Schema.Option(Drawing),
	viewport: Viewport
})

export type PresenceMessage = typeof PresenceMessage.Type
export const PresenceMessage = UiSchema.TaggedEnum({
	ColorChanged: {color: Color},
	CountChanged: {count: CountRead},
	CursorMoved: {cursor: MoveVisitor},
	Resized: {viewport: Viewport},
	SceneChanged: {scene: Schema.Option(Drawing)}
})

// The page's readings, which become the presence's own values here.
export type PresenceHost = {
	readonly motion: Stream.Stream<boolean>
	readonly pointer: Stream.Stream<typeof MoveVisitor.Encoded>
	readonly resize: Stream.Stream<typeof Viewport.Encoded>
	readonly viewport: () => typeof Viewport.Encoded
}

export function initialPresence(host: PresenceHost): PresenceModel {
	return {
		color: Color.literals[0],
		count: AsyncResult.initial(),
		cursor: Option.none(),
		scene: Option.none(),
		viewport: Viewport.make(host.viewport())
	}
}

export function presenceSubscriptions(host: PresenceHost) {
	return [
		Subscription.make(
			'presence',
			Stream.unwrap(
				Effect.map(AtomRegistry.AtomRegistry, registry => {
					const room = AtomRegistry.toStream(registry, sceneAtom)
					const current = Stream.map(room, read =>
						AsyncResult.isSuccess(read) ? Option.some(read.value) : Option.none()
					)
					return Stream.mergeAll<PresenceMessage, never, never>(
						[
							room.pipe(
								Stream.map(read => AsyncResult.map(read, scene => scene.visitors.length)),
								Stream.changes,
								Stream.map(count => PresenceMessage.CountChanged({count}))
							),
							Stream.map(drawings(host.motion, current), scene => PresenceMessage.SceneChanged({scene})),
							pipe(
								registry,
								AtomRegistry.toStream(ownColorAtom),
								Stream.map(color => PresenceMessage.ColorChanged({color}))
							),
							pipe(
								registry,
								AtomRegistry.toStream(ownCursorAtom),
								Stream.filterMap(Filter.fromPredicateOption(Function.identity)),
								Stream.map(cursor => PresenceMessage.CursorMoved({cursor}))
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
		Subscription.make(
			'resize',
			Stream.map(host.resize, viewport => PresenceMessage.Resized({viewport: Viewport.make(viewport)}))
		)
	]
}
