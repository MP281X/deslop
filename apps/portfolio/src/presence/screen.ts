import {Command, Subscription, UiSchema} from '@effect/ui'

import {
	Array,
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
import {KeyValueStore} from 'effect/persistence'
import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'

import {keepValueThroughOutages, reconnectOnDrop} from '@deslop/runtime/client/live-stream'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import {addPageTelemetry, layerPageProtocol} from '@deslop/runtime/web/client'

import {Color, GuestKey, MoveVisitor, PresenceRpcs, Scene, Visitors} from './contract.ts'
import {appendTrails, hasMeaningfulMove} from './shared.ts'

// Each join owns its sender. Only a meaningful move from the last acknowledged position can start it again.
// fallow-ignore-next-line unused-export -- The publisher test drives joins and moves without mounting the presence screen.
export const cursorPublisher = Effect.fnUntraced(function* (moves: Stream.Stream<Option.Option<MoveVisitor>>) {
	const published = yield* Ref.make<Option.Option<MoveVisitor>>(Option.none())
	return function withMoves<A, E, R, E2, R2>(
		join: Stream.Stream<A, E, R>,
		send: (move: MoveVisitor) => Effect.Effect<void, E2, R2>
	) {
		return Stream.unwrap(
			Effect.gen(function* () {
				const joined = yield* Deferred.make<void>()
				const last = yield* Ref.get(published)
				const pending = pipe(
					moves,
					Stream.filterMap(Filter.fromPredicateOption(Function.identity)),
					Stream.dropWhile(move => Option.exists(last, sent => !hasMeaningfulMove(sent, move))),
					Stream.changesWith((previous, next) => !hasMeaningfulMove(previous, next)),
					Stream.buffer({capacity: 1, strategy: 'sliding'}),
					Stream.throttle({cost: Array.length, duration: '50 millis', units: 1}),
					Stream.tap(move =>
						pipe(
							send(move),
							Effect.tap(() => Ref.set(published, Option.some(move))),
							Effect.ignore({log: 'Debug', message: 'The cursor move did not reach the room'})
						)
					)
				)
				return pipe(
					join,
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

// The tab's guest key and label, kept through reloads; the key is a secret its tabs share, never shown or broadcast.
const identityAtom = Atom.keepAlive(
	Atom.kvs({
		defaultValue: () => ({
			key: GuestKey.make(SecureRandom.uuidV4Unsafe()),
			name: `Guest-${String.slice(0, 3)(SecureRandom.uuidV4Unsafe())}`
		}),
		key: 'portfolio.guest',
		mode: 'async',
		runtime: Atom.runtime(KeyValueStore.layerStorage(() => sessionStorage)),
		schema: Schema.Struct({key: GuestKey, name: Schema.NonEmptyString})
	})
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
				const withMoves = yield* cursorPublisher(AtomRegistry.toStream(get.registry, ownCursorAtom))

				// A dropped socket can rejoin, but retrying an unreadable scene will not repair it.
				return keepValueThroughOutages(
					get,
					pipe(
						Stream.unwrap(
							Effect.map(RpcClient, call =>
								withMoves(call('presence.join', {...identity, color: get.once(ownColorAtom)}), cursor =>
									call('presence.move', cursor)
								)
							)
						),
						Stream.tap(scene =>
							Effect.sync(() => {
								pipe(
									scene.visitors,
									Array.findFirst(visitor => visitor.id === scene.own && visitor.color !== get.once(ownColorAtom)),
									Option.map(visitor => get.set(ownColorAtom, visitor.color))
								)
							})
						),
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

const recolorAtom = RpcClient.runtime.fn((_: void, get) => {
	const current = get(ownColorAtom)
	return pipe(
		Random.choice(Array.filter(Color.literals, color => color !== current)),
		Effect.flatMap(color => Effect.flatMap(RpcClient, client => client('presence.recolor', {color}))),
		Effect.ignore({log: 'Debug', message: 'The cursor recolor did not reach the room'})
	)
})

export type Viewport = typeof Viewport.Type
const Viewport = Schema.Struct({height: Schema.Finite, width: Schema.Finite})
const SceneRead = AsyncResult.Schema({
	error: Schema.Unknown,
	success: Schema.Struct({...Scene.fields, trails: Visitors})
})

export type PresenceModel = typeof PresenceModel.Type
export const PresenceModel = Schema.Struct({color: Color, cursor: MoveVisitor, scene: SceneRead, viewport: Viewport})

export const presenceMessages = {
	ColorChanged: {color: Color},
	CursorMoved: {cursor: MoveVisitor},
	Recolored: {},
	Resized: {viewport: Viewport},
	SceneChanged: {scene: SceneRead}
}

const Message = UiSchema.TaggedEnum(presenceMessages)

export type PresenceHost = {
	readonly pointer: Stream.Stream<MoveVisitor>
	readonly resize: Stream.Stream<Viewport>
	readonly viewport: () => Viewport
}

export function initialPresence(host: PresenceHost): PresenceModel {
	return {color: Color.literals[0], cursor: {x: 0.5, y: 0.5}, scene: AsyncResult.initial(), viewport: host.viewport()}
}

export class Recolor extends Command.Service<Recolor>()('Portfolio/Recolor', {args: {}, success: Schema.Void}) {
	static readonly layer = this.toLayer(
		Effect.map(AtomRegistry.AtomRegistry, registry => () => Effect.sync(() => registry.set(recolorAtom, undefined)))
	)
}

function pointerMoves(pointer: Stream.Stream<MoveVisitor>) {
	return Stream.unwrap(
		Effect.map(AtomRegistry.AtomRegistry, registry =>
			pipe(
				pointer,
				Stream.tap(move => Effect.sync(() => registry.set(ownCursorAtom, Option.some(move)))),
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
				Effect.map(AtomRegistry.AtomRegistry, registry =>
					Stream.mergeAll<typeof Message.Type, never, never>(
						[
							pipe(
								registry,
								AtomRegistry.toStream(sceneAtom),
								Stream.map(scene => Message.SceneChanged({scene}))
							),
							pipe(
								registry,
								AtomRegistry.toStream(ownColorAtom),
								Stream.map(color => Message.ColorChanged({color}))
							),
							pipe(
								registry,
								AtomRegistry.toStream(ownCursorAtom),
								Stream.filterMap(Filter.fromPredicateOption(Function.identity)),
								Stream.map(cursor => Message.CursorMoved({cursor}))
							)
						],
						{concurrency: 'unbounded'}
					)
				)
			)
		),
		Subscription.make('pointer', pointerMoves(host.pointer)),
		Subscription.make(
			'resize',
			Stream.map(host.resize, viewport => Message.Resized({viewport}))
		)
	]
}
