// Piece 2 (dynamically loaded after first picture): one-lobby RPC transport, fight sound and startup telemetry.
import {Array, Effect, FiberSet, Function, MutableRef, Number, Option, Stream, Struct, pipe} from 'effect'

import type {HttpClient} from 'effect/http'

import type {FriendsSession, PlayFocus} from './play.ts'
import {playerOf} from './player.ts'
import {Step} from './watch.ts'
import type {Watch} from './watch.ts'

import type {Standing} from '#hands/subject.ts'
import {LobbyClient, LobbyLink} from '#lobby/client.ts'
import type {WireEvent} from '#rules/frame.ts'
import {Game} from '#rules/game.ts'
import type {Land} from '#rules/land.ts'
import {CLEAR} from '#rules/weather.ts'
import {ACTORS, FRIENDS, HZ} from '#rules/wire.ts'
import {FightSound} from '#sound/fight.ts'
import {Hearing} from '#sound/hear.ts'

export const startFriends = Effect.fn('Lobby.startFriends')(function* (
	land: () => Land,
	watch: Watch,
	renew: Effect.Effect<void, never, HttpClient.HttpClient>,
	onReady: (session: FriendsSession) => void
) {
	const link = yield* LobbyLink.make(() => new Game(land()))
	link.onReceived = ms => {
		watch.receives(ms)
	}
	link.onState = () => {
		watch.happened('state from the server')
	}
	link.onReclaim = shrines => {
		watch.counts('reclaims', shrines)
	}
	link.onRetry = reason => {
		watch.lobbyRetry(reason)
	}
	link.onRollback = () => {
		watch.counts('rollbacks')
	}
	link.onSeat = seat => {
		watch.seated(seat)
	}
	link.onReplay = begins => {
		watch.mark(begins ? Step.Simulation : Step.Replay)
	}
	const runSound = yield* FiberSet.makeRuntime()
	const sound = new FightSound(effect => {
		runSound(effect)
	})
	const hearing = new Hearing(sound)
	const signal = yield* Effect.abortSignal
	yield* Effect.addFinalizer(() =>
		Effect.sync(() => {
			sound.close()
		})
	)
	const events = MutableRef.make(Array.empty<WireEvent>())
	link.onEvent = Option.some(ev => {
		if (events.current.length >= 64) events.current = Array.drop(events.current, 1)
		events.current[events.current.length] = ev
	})
	for (const name of ['pointerdown', 'pointerup', 'touchend', 'keydown'] as const) {
		document.addEventListener(
			name,
			() => {
				if (!document.hidden) sound.start()
			},
			{signal}
		)
	}
	document.addEventListener(
		'visibilitychange',
		() => {
			if (document.hidden) sound.leave()
		},
		{signal}
	)
	addEventListener(
		'pagehide',
		() => {
			sound.leave()
		},
		{signal}
	)

	onReady({
		admin: () => link.admin,
		adminAction(action) {
			link.sendAdmin(action)
		},
		away: link.away,
		canSpawn: () => Option.exists(link.phone, phone => phone.live.canSpawn),
		dry() {
			sound.event({n: 'dry'})
		},
		events() {
			return MutableRef.getAndSet(events, Array.empty<WireEvent>())
		},
		foeCount: () =>
			Option.match(link.phone, {
				onNone: Function.constant(0),
				onSome: phone =>
					Array.countBy(Array.range(FRIENDS, Number.decrement(ACTORS)), slot => phone.live.m.on[slot] === 1)
			}),
		full: () => link.full,
		hear(told, here, listener, focus) {
			sound.frame(listener, focus.seconds, focus.sky.rain, focus.sky.wind)
			sound.watch(here)
			for (const ev of Array.takeRight(told, 32)) hearing.hear(ev, focus.seconds, here)
		},
		lost: () => link.lost,
		manner: () =>
			Option.match(link.phone, {onNone: Function.constant('fight' as const), onSome: phone => phone.live.m.manner}),
		network: window => link.network(window),
		player() {
			return Option.flatMap(link.phone, phone =>
				playerOf(phone.live, phone.slot, {
					shown: other => {
						if (other !== phone.slot && other < FRIENDS) {
							return pipe(phone.puppet(other), Option.filter(Struct.get('on')), Option.map(Struct.get('body')))
						}
						return phone.live.m.on[other] === 1 ? phone.live.m.fighter(other) : Option.none()
					}
				})
			)
		},
		rename(name) {
			link.rename(name)
		},
		roster: () => link.roster,
		sky: () => Option.match(link.phone, {onNone: Function.constant(CLEAR), onSome: phone => phone.live.sky}),
		soundStats: window => sound.stats(window),
		standing() {
			return Option.match(link.phone, {
				onNone: () => Array.empty<Standing>(),
				onSome: phone =>
					Array.flatMap(phone.shown, (at, slot) => {
						if (slot !== phone.slot && slot < FRIENDS) {
							return pipe(
								phone.puppet(slot),
								Option.filter(Struct.get('on')),
								Option.map(
									puppet =>
										({
											at: puppet.at,
											body: puppet.body,
											colour: phone.closed.friends[slot]?.colour ?? -1,
											down: puppet.down,
											ink: puppet.ink,
											left: puppet.life,
											name: link.names[slot] ?? '',
											nth: Number.increment(slot)
										}) satisfies Standing
								),
								Option.toArray
							)
						}
						return pipe(
							phone.live.m.fighter(slot),
							Option.filter(() => at.on),
							Option.map(body => ({
								at: at.path.at,
								body,
								colour: phone.closed.friends[slot]?.colour ?? -1,
								down: at.down,
								ink: Option.match(phone.closed.m.fighter(slot), {
									onNone: Function.constant(0),
									onSome: closed => (closed.ground.returned === body.ground.returned ? closed.ink : body.ink)
								}),
								left: at.life,
								name: '',
								nth: slot === phone.slot ? 0 : Number.increment(slot)
							})),
							Option.toArray
						)
					})
			})
		},
		substeps() {
			return Option.match(link.phone, {
				onNone: () => ({replays: 0, substeps: 0}),
				onSome: phone => ({replays: phone.lastReplays, substeps: phone.lastSubsteps})
			})
		},
		tick(nowMs, readInput, picture) {
			link.tick(nowMs, readInput)
			return Option.flatMap(link.phone, phone => {
				phone.present(picture)
				return pipe(
					phone.shown,
					Array.get(phone.slot),
					Option.filter(Struct.get('on')),
					Option.map(
						actor =>
							({
								seconds: phone.now / HZ,
								sky: phone.live.sky,
								x: actor.path.at.x,
								y: actor.path.at.y,
								z: actor.path.at.z
							}) satisfies PlayFocus
					)
				)
			})
		},
		undying: () =>
			Option.exists(link.phone, phone => Option.exists(phone.live.m.fighter(phone.slot), me => me.least > 0)),
		waitReason: () => link.waitReason
	})

	const isSeen = Stream.fromEventListener(document, 'visibilitychange').pipe(
		Stream.prepend([undefined]),
		Stream.map(() => !document.hidden),
		Stream.changes,
		Stream.switchMap(visible =>
			visible ? Stream.succeed(true) : Stream.fromEffect(Effect.as(Effect.sleep('2 seconds'), false))
		),
		Stream.changes
	)
	yield* link.play(LobbyClient.layer, isSeen, renew)
})
