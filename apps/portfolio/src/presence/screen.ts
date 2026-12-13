import {
	Array,
	Cause,
	Deferred,
	Effect,
	Filter,
	Function,
	Option,
	Random,
	Ref,
	Schema,
	Stream,
	String,
	Tuple,
	pipe
} from 'effect'

import {SecureRandom} from 'effect/crypto'
import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Subscription, UiSchema} from 'effect/ui'

import {keepValueThroughOutages, reconnectOnDrop} from '@deslop/runtime/client/live-stream'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import {addPageTelemetry, layerPageProtocol} from '@deslop/runtime/web/client'

import {Color, GuestKey, MoveVisitor, PresenceError, PresenceRpcs, Scene, Visitors} from './contract.ts'
import {appendTrails, hasMeaningfulMove} from './shared.ts'

// Where a tab keeps its guest, and the channel its sibling tabs share it on.
const GUEST = 'portfolio.guest'

type Identity = typeof Identity.Type
const Identity = Schema.Struct({key: GuestKey, name: Schema.NonEmptyString})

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
					Stream.dropWhile(move => last !== undefined && !hasMeaningfulMove(last, move)),
					Stream.changesWith((previous, next) => !hasMeaningfulMove(previous, next)),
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
					Stream.drainFork(Stream.flatMap(Stream.fromEffect(Deferred.await(joined)), () => pending))
				)
			})
		)
	}
})

addPageTelemetry('@deslop/portfolio')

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

// The tab's guest key and label: kept through reloads in the tab's own storage and shared with its open sibling tabs, never anywhere that outlives them. A browser may refuse that storage, as private windows and blocked storage do, and then the guest lives as long as the page. The key is a secret its tabs share, never shown or broadcast to the room.
const identityAtom = Atom.keepAlive(
	Atom.make(
		Effect.gen(function* () {
			const channel = Option.liftThrowable(() => new BroadcastChannel(GUEST))()
			// The guest this tab kept before a reload.
			const identity = yield* pipe(
				Option.liftThrowable(() => sessionStorage.getItem(GUEST))(),
				Option.flatMap(Option.fromNullOr),
				Option.flatMap(Schema.decodeUnknownOption(Schema.fromJsonString(Identity))),
				Option.match({
					onNone: () =>
						Effect.map(
							askedIdentity(channel),
							Option.getOrElse(() => ({
								key: GuestKey.make(SecureRandom.uuidV4Unsafe()),
								name: `Guest-${String.slice(SecureRandom.uuidV4Unsafe(), 0, 3)}`
							}))
						),
					onSome: Effect.succeed
				})
			)
			Option.liftThrowable(() =>
				sessionStorage.setItem(GUEST, Schema.encodeSync(Schema.fromJsonString(Identity))(identity))
			)()
			// The page answers every sibling tab that asks for as long as it is open.
			Option.map(channel, open =>
				open.addEventListener('message', event => {
					// oxlint-disable-next-line unicorn/require-post-message-target-origin -- a BroadcastChannel reaches only this origin's tabs.
					if (event.data === 'ask') open.postMessage(identity)
				})
			)
			return identity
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

// The room as this tab last read it, with the trails its cursors left since it joined; a rejoin starts with no trails, and an outage past the quiet reconnect fails it until a scene arrives again.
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
					withMoves(
						Stream.suspend(() => call('presence.join', {...identity, color: get.once(ownColorAtom)})),
						cursor => call('presence.move', cursor)
					).pipe(
						Stream.map(scene => {
							for (const visitor of scene.visitors) {
								if (visitor.id === scene.own && visitor.color !== get.once(ownColorAtom)) {
									get.set(ownColorAtom, visitor.color)
									break
								}
							}
							return scene
						}),
						Stream.mapAccum(
							() => ({bots: [], trails: [], visitors: []}),
							(previous: {bots: Visitors; trails: Visitors; visitors: Visitors}, update: Scene) => {
								const next = {...update, trails: appendTrails(previous.trails, previous, update)}
								return Tuple.make(next, [next])
							}
						)
					),
					reconnectOnDrop
				)
			})
		)
	)
)

export type Viewport = typeof Viewport.Type
const Viewport = Schema.Struct({height: Schema.Finite, width: Schema.Finite})
const SceneRead = AsyncResult.Schema({
	error: Schema.Union([PresenceError, RpcClientError.RpcClientError, Schema.declare(Cause.isNoSuchElementError)]),
	success: Schema.Struct({...Scene.fields, trails: Visitors})
})

export type PresenceModel = typeof PresenceModel.Type
// No cursor until this tab's pointer first moves: the system pointer shows until then.
export const PresenceModel = Schema.Struct({
	color: Color,
	cursor: Schema.Option(MoveVisitor),
	scene: SceneRead,
	viewport: Viewport
})

export const PresenceMessage = UiSchema.TaggedEnum({
	ColorChanged: {color: Color},
	CursorMoved: {cursor: MoveVisitor},
	Resized: {viewport: Viewport},
	SceneChanged: {scene: SceneRead}
})

export type PresenceHost = {
	readonly pointer: Stream.Stream<MoveVisitor>
	readonly resize: Stream.Stream<Viewport>
	readonly viewport: () => Viewport
}

export function initialPresence(host: PresenceHost): PresenceModel {
	return {color: Color.literals[0], cursor: Option.none(), scene: AsyncResult.initial(), viewport: host.viewport()}
}

export function presenceSubscriptions(host: PresenceHost) {
	return [
		Subscription.make(
			'presence',
			Stream.unwrap(
				Effect.map(AtomRegistry.AtomRegistry, registry =>
					Stream.mergeAll<typeof PresenceMessage.Type, never, never>(
						[
							pipe(
								registry,
								AtomRegistry.toStream(sceneAtom),
								Stream.map(scene => PresenceMessage.SceneChanged({scene}))
							),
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
				)
			)
		),
		Subscription.make(
			'pointer',
			Stream.unwrap(
				Effect.map(AtomRegistry.AtomRegistry, registry =>
					host.pointer.pipe(
						Stream.tap(move => Effect.sync(() => registry.set(ownCursorAtom, Option.some(move)))),
						Stream.drain
					)
				)
			)
		),
		Subscription.make(
			'resize',
			Stream.map(host.resize, viewport => PresenceMessage.Resized({viewport}))
		)
	]
}
