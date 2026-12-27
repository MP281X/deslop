import {Array, Effect, Layer, Option, Predicate, PubSub, Random, Stream, String} from 'effect'

import {FetchHttpClient, HttpClientRequest} from 'effect/http'

import {showPublicWeb} from '@deslop/components/web/page'
import {fetchDecoded, okText} from '@deslop/runtime/shared/fetch'

import {Sound} from '#brush/sound.ts'
import {Menu} from '#menu/view.ts'
import {Room, SignalClient} from '#room/client.ts'
import type {Style} from '#stage/drawing.ts'
import {playWorlds} from '#stage/play.ts'

// Where the page keeps its game while it is opened anew.
const KEPT = 'signal-game'

function takeKept() {
	try {
		const kept = Option.fromNullishOr(sessionStorage.getItem(KEPT))
		sessionStorage.removeItem(KEPT)
		return kept
	} catch {
		return Option.none()
	}
}

function keep(room: Room) {
	Option.map(room.keep(), game => {
		try {
			sessionStorage.setItem(KEPT, game)
		} catch {
			// A private window keeps nothing.
		}
	})
}

// The server may be another version by now, with another page: then this one opens anew and goes on with its game.
const renew = fetchDecoded(HttpClientRequest.get('/'), okText, '3 seconds').pipe(
	Effect.map(page => {
		if (!String.includes(page, new URL(import.meta.url).pathname)) location.reload()
	}),
	Effect.ignore({log: 'Debug', message: 'The server is not back yet'})
)

Effect.gen(function* () {
	const screen = document.getElementById('screen')
	const root = document.getElementById('root')
	if (Predicate.isNull(screen) || Predicate.isNull(root)) return yield* Effect.die('Signal has no page to play on')
	// Taken, so a copy of this tab does not play on the same seat.
	const room = yield* Room.make(yield* Random.nextInt, takeKept())
	const sound = new Sound()
	const styles = yield* PubSub.sliding<readonly Style[]>({capacity: 1, replay: 1})
	document.addEventListener('visibilitychange', () => {
		takeKept()
		if (document.hidden) keep(room)
	})
	for (const name of ['pointerup', 'keydown']) {
		document.addEventListener(name, () => {
			sound.unlock()
		})
	}
	yield* Layer.build(
		showPublicWeb(
			elements =>
				Menu(elements, {
					closed: () => {
						if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
					},
					offers: () =>
						Stream.zipLatestWith(
							room.changes(),
							Stream.concat(Stream.succeed<readonly Style[]>([]), Stream.fromPubSub(styles)),
							(choice, offered) => ({choice, styles: offered})
						),
					pick: choice => {
						room.choose(choice)
					}
				}),
			root,
			Option.none()
		)
	)
	// Another app may take the graphics chip away: the page opens anew once it is looked at. Lost again right after that, it waits for a tap.
	const early = Array.some(
		performance.getEntriesByType('navigation'),
		one => Predicate.hasProperty(one, 'type') && one.type === 'reload'
	)
		? performance.now() + 8000
		: 0
	screen.addEventListener(
		'webglcontextlost',
		event => {
			// A world that was left gives its own back.
			if (!(event.target instanceof Node && screen.contains(event.target))) return
			if (performance.now() < early) {
				document.body.classList.add('failed')
				return
			}
			if (!document.hidden) {
				keep(room)
				location.reload()
			}
			document.addEventListener('visibilitychange', () => {
				if (document.hidden) return
				keep(room)
				location.reload()
			})
		},
		{capture: true}
	)
	const isSeen = Stream.fromEventListener(document, 'visibilitychange').pipe(
		Stream.prepend([undefined]),
		Stream.map(() => !document.hidden),
		Stream.changes
	)
	yield* Effect.forkScoped(room.play(SignalClient.layer, isSeen, renew))
	yield* Effect.repeat(Effect.sleep('10 millis'), {until: () => room.isReady()})
	yield* playWorlds({offer: offered => PubSub.publish(styles, offered), room, screen, sound})
}).pipe(
	Effect.tapCause(cause =>
		Effect.andThen(
			Effect.logError('Signal startup failed', cause),
			Effect.sync(() => {
				document.body.classList.add('failed')
			})
		)
	),
	Layer.effectDiscard,
	Layer.provide(FetchHttpClient.layer),
	Layer.launch,
	Effect.runFork
)
