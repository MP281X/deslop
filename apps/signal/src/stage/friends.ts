// Piece 2 (dynamically loaded after first picture): one-lobby RPC transport, fight sound and startup telemetry.
import {
	Array,
	Effect,
	FiberSet,
	Function,
	MutableRef,
	Number,
	Option,
	Stream,
	Struct,
	SubscriptionRef,
	pipe
} from 'effect'

import type {HttpClient} from 'effect/http'

import type {FriendsSession} from './play.ts'
import {playerOf} from './player.ts'
import {Step} from './watch.ts'
import type {Watch} from './watch.ts'

import type {Standing} from '#hands/subject.ts'
import {LobbyClient, LobbyLink} from '#lobby/client.ts'
import type {WireEvent} from '#rules/frame.ts'
import {Game} from '#rules/game.ts'
import type {Land} from '#rules/land.ts'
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
	link.onRetry = (reason, retries) => {
		watch.lobbyRetry(reason, retries)
	}
	link.onReplay = begins => {
		watch.mark(begins ? Step.Simulation : Step.Replay)
	}
	const runSound = yield* FiberSet.makeRuntime()
	const sound = new FightSound(effect => {
		runSound(effect)
	})
	const hearing = new Hearing(sound)
	const events = MutableRef.make(Array.empty<WireEvent>())
	link.onEvent = Option.some(ev => {
		if (events.current.length >= 64) events.current = Array.drop(events.current, 1)
		events.current[events.current.length] = ev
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

	function standing() {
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
	}

	// While he plays in Dev mode his place in the shared world is free.
	const resting = yield* SubscriptionRef.make(false)
	const gone = MutableRef.make(false)
	function hear(...[told, here, listener, focus, noise]: Parameters<FriendsSession['hear']>) {
		sound.frame(listener, focus.seconds)
		sound.watch(here)
		for (const ev of Array.takeRight(told, 32)) hearing.hear(ev, focus.seconds, noise, here)
	}

	onReady({
		admin: () => link.admin,
		adminAction(action) {
			link.sendAdmin(action)
		},
		away: link.away,
		dry() {
			sound.event({n: 'dry'})
		},
		foeCount: () =>
			Option.match(link.phone, {
				onNone: Function.constant(0),
				onSome: phone =>
					Array.countBy(Array.range(FRIENDS, Number.decrement(ACTORS)), slot => phone.live.m.on[slot] === 1)
			}),
		frame(listener, focus, noise) {
			const told = MutableRef.getAndSet(events, Array.empty<WireEvent>())
			hear(told, standing(), listener, focus, noise)
			return told
		},
		full: () => link.full,
		hear,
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
		rest(options) {
			gone.current = options.on
			// The word that he goes leaves before its line is cut; he may be back by then.
			runSound(
				Effect.andThen(
					options.on ? Effect.timeoutOption(link.goodbye, '1 second') : Effect.void,
					Effect.suspend(() => SubscriptionRef.set(resting, gone.current))
				)
			)
		},
		standing,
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
					Option.map(actor => ({seconds: phone.now / HZ, x: actor.path.at.x, y: actor.path.at.y, z: actor.path.at.z}))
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
		Stream.zipLatestWith(SubscriptionRef.changes(resting), (seen, rests) => seen && !rests),
		Stream.changes
	)
	yield* link.play(LobbyClient.layer, isSeen, renew)
})
