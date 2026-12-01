import {Array, Effect, Option, Random, Schema, Stream, String, Tuple, pipe} from 'effect'

import {SecureRandom} from 'effect/crypto'
import {KeyValueStore} from 'effect/persistence'
import {Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'

import {keepValueThroughOutages, reconnectOnDrop} from '@deslop/runtime/client/live-stream'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import {addPageTelemetry, layerPageProtocol} from '@deslop/runtime/web/client'

import {Color, GuestKey, RpcContracts} from '#contracts'
import type {MoveVisitor, Scene, Visitors} from '#contracts'

import {cursorPublisher} from '#web/presence/publisher.ts'
import {appendTrails} from '#web/presence/trails.ts'

addPageTelemetry('@deslop/portfolio')

class RpcClient extends AtomRpc.Service<RpcClient>()('@deslop/portfolio/web/presence/client/RpcClient', {
	group: RpcContracts.middleware(RpcStream),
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
export const ownColorAtom = Atom.make(
	Array.headNonEmpty(
		Array.rotate(
			Color.literals,
			Math.floor(Random.Random.defaultValue().nextDoubleUnsafe() * Array.length(Color.literals))
		)
	)
)

// Changes only with this tab's pointer: a tab joining for a guest already present must not move the shared cursor.
export const ownCursorAtom = Atom.make(Option.none<MoveVisitor>())

// The room as this tab last read it, with the trails its cursors left since it joined; a rejoin starts with no trails, and an outage past the quiet reconnect fails it until a scene arrives again.
export const sceneAtom = Atom.keepAlive(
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

export const recolorAtom = RpcClient.runtime.fn((_: void, get) => {
	const current = get(ownColorAtom)
	return pipe(
		Random.choice(Array.filter(Color.literals, color => color !== current)),
		Effect.flatMap(color => Effect.flatMap(RpcClient, client => client('presence.recolor', {color}))),
		Effect.ignore({log: 'Debug', message: 'The cursor recolor did not reach the room'})
	)
})
