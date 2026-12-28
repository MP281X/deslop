// Piece 2 (dynamically loaded after first picture): one-lobby RPC transport, fight sound and startup telemetry.
import {Array, Effect, FiberSet, Function, MutableRef, Number, Option, Stream, String, Struct, pipe} from 'effect'

import {HttpClientRequest} from 'effect/http'

import {fetchDecoded, okText} from '@deslop/runtime/shared/fetch'

import type {FriendsSession} from './play.ts'
import {playerOf} from './player.ts'

import type {Standing} from '#hands/subject.ts'
import {LobbyClient, LobbyLink} from '#lobby/client.ts'
import {Feeling, StartRecord} from '#lobby/contract.ts'
import type {WireEvent} from '#rules/frame.ts'
import {Game} from '#rules/game.ts'
import type {Land} from '#rules/land.ts'
import {HZ} from '#rules/wire.ts'
import {FightSound} from '#sound/fight.ts'
import {Hearing} from '#sound/hear.ts'

export const startFriends = Effect.fn('Lobby.startFriends')(function* (
	entryPath: string,
	land: () => Land,
	onReady: (session: FriendsSession) => void
) {
	const link = yield* LobbyLink.make(() => new Game(land()))
	const runSound = yield* FiberSet.makeRuntime()
	const sound = new FightSound(effect => {
		runSound(effect)
	})
	const hearing = new Hearing(sound)
	const events = MutableRef.make(Array.empty<WireEvent>())
	const strikes = MutableRef.make(0)
	link.onEvent = Option.some(ev => {
		if (events.current.length >= 64) events.current = Array.drop(events.current, 1)
		events.current[events.current.length] = ev
		const localSlot = Option.match(link.phone, {onNone: Function.constant(-1), onSome: phone => phone.slot})
		if (ev.source === localSlot && (ev.n === 'hit' || ev.n === 'crit' || ev.n === 'block')) {
			MutableRef.increment(strikes)
		}
	})
	for (const name of ['pointerdown', 'pointerup', 'touchend', 'keydown'] as const) {
		document.addEventListener(name, () => {
			sound.start()
		})
	}
	document.addEventListener('visibilitychange', () => {
		if (document.hidden) sound.leave()
	})
	addEventListener('pagehide', () => {
		sound.leave()
	})

	onReady({
		away: link.away,
		dry() {
			sound.event({n: 'dry'})
		},
		feel(feeling) {
			link.feel(Feeling.make(feeling))
		},
		frame(listener, focus, noise) {
			sound.frame(listener, focus.seconds, [focus.x, focus.y, focus.z])
			const told = MutableRef.getAndSet(events, Array.empty<WireEvent>())
			Option.map(link.phone, phone => {
				for (const ev of Array.takeRight(told, 32)) hearing.hear(ev, focus.seconds, noise, phone.slot)
			})
			return told
		},
		full: () => link.full,
		lost: () => link.lost,
		people() {
			return Option.match(link.phone, {
				onNone: Function.constant(1),
				onSome: phone => Array.countBy(phone.shown, Struct.get('on'))
			})
		},
		player() {
			return Option.flatMap(link.phone, phone => playerOf(phone.live, phone.slot, strikes.current))
		},
		reportStart(record) {
			link.reportStart(StartRecord.make(record))
		},
		standing() {
			return Option.match(link.phone, {
				onNone: () => Array.empty<Standing>(),
				onSome: phone =>
					Array.flatMap(phone.shown, (at, slot) =>
						pipe(
							phone.live.m.fighter(slot),
							Option.filter(() => at.on),
							Option.map(body => ({
								at,
								body,
								ink: Option.match(phone.closed.m.fighter(slot), {
									onNone: Function.constant(0),
									onSome: closed => (closed.ground.returned === body.ground.returned ? closed.ink : body.ink)
								}),
								left: at.life,
								nth: slot === phone.slot ? 0 : Number.increment(slot)
							})),
							Option.toArray
						)
					)
			})
		},
		tick(nowMs, readInput) {
			link.tick(nowMs, readInput)
			return Option.flatMap(link.phone, phone =>
				pipe(
					phone.shown,
					Array.get(phone.slot),
					Option.map(actor => ({seconds: phone.now / HZ, x: actor.x, y: actor.y, z: actor.z}))
				)
			)
		}
	})

	const isSeen = Stream.fromEventListener(document, 'visibilitychange').pipe(
		Stream.prepend([undefined]),
		Stream.map(() => !document.hidden),
		Stream.changes
	)
	const renew = fetchDecoded(HttpClientRequest.get('/'), okText, '3 seconds').pipe(
		// Another version by now: this page never joins with it.
		Effect.flatMap(page =>
			String.includes(page, entryPath)
				? Effect.void
				: Effect.andThen(
						Effect.sync(() => {
							location.reload()
						}),
						Effect.never
					)
		),
		Effect.ignore({log: 'Debug', message: 'The server is not back yet'})
	)
	yield* link.play(LobbyClient.layer, isSeen, renew)
})
