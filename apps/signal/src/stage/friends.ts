// Piece 2 (dynamically loaded after first picture): the fight as the lobby's line has it, and how it sounds.
import {Array, Effect, FiberSet, Function, Number, Option, Struct, pipe} from 'effect'

import type {HttpClient} from 'effect/http'

import type {Watch} from './watch.ts'

import type {Player} from '#hands/hands.ts'
import type {Standing} from '#hands/subject.ts'
import {LobbyClient, LobbyLink} from '#lobby/client.ts'
import type {WireEvent} from '#rules/frame.ts'
import {Game} from '#rules/game.ts'
import type {Land} from '#rules/land.ts'
import type {Spot} from '#rules/math.ts'
import type {Phone} from '#rules/phone.ts'
import type {Sky} from '#rules/weather.ts'
import {FRIENDS, HZ} from '#rules/wire.ts'
import type {ActorInput} from '#rules/wire.ts'
import {FightSound} from '#sound/fight.ts'
import {Hearing} from '#sound/hear.ts'
import {onLeave, whileUnseen} from '#stretch/signs.ts'

export type PlayFocus = Spot & {
	// Of the server's clock.
	readonly seconds: number
	readonly sky: Readonly<Sky>
}

// A friend as he is drawn here, between what the server said of him.
function puppetOf(phone: Phone, slot: number) {
	return Option.filter(phone.puppet(slot), Struct.get('on'))
}

export class Friends {
	readonly link: LobbyLink
	readonly sound: FightSound
	private readonly hearing: Hearing

	constructor(link: LobbyLink, sound: FightSound) {
		this.link = link
		this.sound = sound
		this.hearing = new Hearing(sound)
	}

	// Sounds what was told, and what these bodies are doing.
	hear(
		told: readonly WireEvent[],
		here: readonly Standing[],
		listener: Spot & {readonly yaw: number},
		focus: PlayFocus
	) {
		this.sound.frame(listener, focus.seconds, focus.sky.rain, focus.sky.wind)
		this.sound.watch(here)
		for (const ev of Array.takeRight(told, 32)) this.hearing.hear(ev, focus.seconds, here)
	}

	player() {
		return Option.flatMap(this.link.phone, phone =>
			Option.map(
				phone.live.m.fighter(phone.slot),
				me =>
					({
						foe: other => {
							if (other !== phone.slot && other < FRIENDS) {
								return Option.map(puppetOf(phone, other), Struct.get('body'))
							}
							return phone.live.m.on[other] === 1 ? phone.live.m.fighter(other) : Option.none()
						},
						land: phone.live.land,
						me,
						untilRise: phone.live.untilRise(phone.slot)
					}) satisfies Player
			)
		)
	}

	standing() {
		return Array.flatMap(Option.toArray(this.link.phone), phone =>
			Array.flatMap(phone.shown, (at, slot) => {
				const colour = phone.closed.friends[slot]?.colour ?? -1
				if (slot !== phone.slot && slot < FRIENDS) {
					return pipe(
						puppetOf(phone, slot),
						Option.map(puppet => ({
							at: puppet.at,
							body: puppet.body,
							colour,
							down: puppet.down,
							ink: puppet.ink,
							left: puppet.life,
							name: this.link.names[slot] ?? '',
							nth: Number.increment(slot)
						})),
						Option.toArray
					)
				}
				return pipe(
					phone.live.m.fighter(slot),
					Option.filter(() => at.on),
					Option.map(body => ({
						at: at.path.at,
						body,
						colour,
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
		)
	}

	tick(nowMs: number, readInput: (tick: number) => ActorInput, picture: number) {
		this.link.tick(nowMs, readInput)
		return Option.flatMap(this.link.phone, phone => {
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
	}
}

export const startFriends = Effect.fn('Lobby.startFriends')(function* (
	land: () => Land,
	watch: Watch,
	renew: Effect.Effect<void, never, HttpClient.HttpClient>,
	onReady: (friends: Friends) => void
) {
	const link = yield* LobbyLink.make(() => new Game(land()), watch)
	const runSound = yield* FiberSet.makeRuntime()
	const sound = new FightSound(effect => {
		runSound(effect)
	})
	const signal = yield* Effect.abortSignal
	yield* Effect.addFinalizer(() =>
		Effect.sync(() => {
			sound.close()
		})
	)
	for (const name of ['pointerdown', 'pointerup', 'touchend', 'keydown'] as const) {
		document.addEventListener(
			name,
			() => {
				sound.start()
			},
			{signal}
		)
	}
	yield* onLeave(() => {
		sound.leave()
	})
	yield* whileUnseen(() => {
		sound.leave()
	})
	onReady(new Friends(link, sound))
	return yield* link.play(LobbyClient.layer, renew)
})
