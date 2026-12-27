import {Cause, Effect, Function, Layer, Option, Predicate, Stream, String} from 'effect'

import {FetchHttpClient, HttpClientRequest} from 'effect/http'

import {fetchDecoded, okText} from '@deslop/runtime/shared/fetch'

import {LobbyClient, LobbyLink} from '#lobby/client.ts'
import {createTestLand} from '#rules/land.ts'
import {Game, StandInMany} from '#rules/simulation.ts'
import {FRIENDS} from '#rules/wire.ts'
import {FightSound} from '#sound/fight.ts'
import {startOpening} from '#stage/opening.ts'
import {playGame} from '#stage/play.ts'

// The server may be another version by now, with another page: then this one opens anew.
const renew = fetchDecoded(HttpClientRequest.get('/'), okText, '3 seconds').pipe(
	Effect.map(page => {
		if (!String.includes(page, new URL(import.meta.url).pathname)) location.reload()
	}),
	Effect.ignore({log: 'Debug', message: 'The server is not back yet'})
)

function moveLabel(move: number) {
	if (move === 3) return 'heavy'
	if (move === 4) return 'slam'
	if (move === 5) return 'fallcut'
	return undefined
}

Effect.gen(function* () {
	const opening = yield* startOpening()
	addEventListener('error', event => {
		opening.fault(event.message)
	})
	addEventListener('unhandledrejection', event => {
		opening.fault(`${event.reason}`)
	})
	const screen = document.getElementById('screen')
	if (Predicate.isNull(screen)) return yield* Effect.die('Signal has no page to play on')

	const link = yield* LobbyLink.make(() => new Game(options => new StandInMany(options), createTestLand()))
	const sound = new FightSound()
	link.onEvent = Option.some(ev => {
		const localSlot = Option.match(link.phone, {onNone: Function.constant(-1), onSome: phone => phone.slot})
		const isFoeSource = ev.source >= FRIENDS
		const otherFriendHurt = ev.n === 'hurt' && ev.source !== localSlot
		sound.event({
			at: [ev.x, 1, ev.z],
			m: moveLabel(ev.move),
			n: ev.n,
			p: ev.harm > 0 ? 1.2 : 1,
			target: ev.target >= 0 && ev.target === localSlot ? 'hero' : undefined,
			who: isFoeSource || otherFriendHurt ? 1 : 0
		})
	})

	for (const name of ['pointerdown', 'pointerup', 'touchend', 'keydown'] as const) {
		document.addEventListener(name, () => {
			sound.start()
		})
	}
	function recoverAudio() {
		if (document.visibilityState === 'visible') sound.resume()
		else sound.suspend()
	}
	document.addEventListener('visibilitychange', recoverAudio)
	addEventListener('pageshow', recoverAudio)
	addEventListener('focus', recoverAudio)

	const isSeen = Stream.fromEventListener(document, 'visibilitychange').pipe(
		Stream.prepend([undefined]),
		Stream.map(() => !document.hidden),
		Stream.changes
	)
	yield* Effect.forkScoped(link.play(LobbyClient.layer, isSeen, renew))
	return yield* Effect.tapCause(playGame({link, opening, screen, sound}), cause =>
		Effect.sync(() => {
			opening.fault(Cause.pretty(cause))
		})
	)
}).pipe(
	Effect.tapCause(cause =>
		Effect.andThen(
			Effect.logError('Signal startup failed', cause),
			Effect.sync(() => {
				const cover = document.getElementById('cover')
				if (Predicate.isNull(cover) || !cover.classList.contains('error')) {
					document.body.classList.add('failed')
				}
			})
		)
	),
	Layer.effectDiscard,
	Layer.provide(FetchHttpClient.layer),
	Layer.launch,
	Effect.runFork
)
