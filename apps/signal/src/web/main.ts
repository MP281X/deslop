import {Array, Effect, Layer, Number, Option, Predicate, Random, Stream, String, pipe} from 'effect'

import {FetchHttpClient, HttpClientRequest} from 'effect/http'

import {showPublicWeb} from '@deslop/components/web/page'
import {fetchDecoded, okText} from '@deslop/runtime/shared/fetch'

import {Lesson} from '#game/hands.ts'
import {Play} from '#game/play.ts'
import {Menu} from '#menu/view.ts'
import {loadFigures} from '#rig/figures.ts'
import {SignalClient, Room} from '#room/client.ts'
import type {SkillName} from '#rules/brain.ts'

// Where the page keeps its fight while it is opened anew.
const KEPT = 'signal-fight'

const BOT_NAMES: Readonly<Record<string, SkillName>> = {
	beginner: 'beginner',
	friend: 'friend',
	good: 'good',
	masher: 'masher',
	reader: 'reader'
}

function keptUnder(key: string) {
	try {
		return Option.fromNullishOr(localStorage.getItem(key))
	} catch {
		return Option.none()
	}
}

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
	Option.map(room.keep(), fight => {
		try {
			sessionStorage.setItem(KEPT, fight)
		} catch {
			// A private window keeps nothing.
		}
	})
}

// The server may be another version by now, with another page: then this one opens anew and goes on with its fight.
const renew = fetchDecoded(HttpClientRequest.get('/'), okText, '3 seconds').pipe(
	Effect.map(page => {
		if (!String.includes(page, new URL(import.meta.url).pathname)) location.reload()
	}),
	Effect.ignore({log: 'Debug', message: 'The server is not back yet'})
)

Effect.gen(function* () {
	const canvas = document.getElementById('c')
	const hud = document.getElementById('hud')
	const root = document.getElementById('root')
	const full = document.getElementById('full')
	const hands = document.getElementById('hands')
	const again = document.getElementById('again')
	if (
		!(canvas instanceof HTMLCanvasElement) ||
		!(hud instanceof HTMLCanvasElement) ||
		!(hands instanceof HTMLCanvasElement) ||
		Predicate.isNull(root)
	) {
		return yield* Effect.die('Signal has no page to play on')
	}
	const params = new URLSearchParams(location.search)
	const isStill = params.has('still')
	const bot = pipe(
		params.get('play'),
		Option.fromNullishOr,
		Option.flatMapNullishOr(key => BOT_NAMES[key])
	)
	const parsedSeed = pipe(params.get('seed'), Option.fromNullishOr, Option.flatMap(Number.parse))
	const seenBefore = Option.isSome(keptUnder('signal'))
	const learn = params.has('learn') || (!isStill && Option.isNone(bot) && !seenBefore)

	const figures = yield* loadFigures
	// Taken, so a copy of this tab does not fight on the same seat.
	const kept = isStill ? Option.none<string>() : takeKept()
	const seed = yield* Option.match(parsedSeed, {
		onNone: () => (isStill ? Effect.succeed(3) : Random.nextInt),
		onSome: Effect.succeed
	})
	const room = yield* Room.make(seed, kept, {learn})
	if (!isStill) {
		document.addEventListener('visibilitychange', () => {
			takeKept()
			if (document.hidden) keep(room)
		})
	}
	const play = new Play(
		room,
		{
			body: document.body,
			canvas,
			full: full instanceof HTMLButtonElement ? Option.some(full) : Option.none(),
			hands,
			hud,
			known:
				isStill || Option.isSome(bot)
					? Lesson.literals
					: pipe(
							keptUnder('signal-hands'),
							Option.filter(() => !params.has('learn')),
							Option.match({onNone: Array.empty<string>, onSome: String.split(' ')})
						)
		},
		figures,
		Option.match(bot, {onNone: () => ({still: isStill}), onSome: name => ({bot: name, still: isStill})})
	)
	yield* Layer.build(
		showPublicWeb(
			elements =>
				Menu(elements, {
					changes: () => room.changes(),
					leaves: () =>
						pipe(
							Stream.fromEventListener<KeyboardEvent>(document, 'keydown'),
							Stream.filter(ev => ev.code === 'Escape'),
							Stream.merge(
								Stream.filter(
									Stream.fromEventListener<PointerEvent>(document, 'pointerdown'),
									ev => !(ev.target instanceof Node && root.contains(ev.target))
								)
							)
						),
					touch: change => {
						room.touch(change)
					}
				}),
			root,
			Option.none()
		)
	)
	if (isStill) {
		yield* Effect.map(
			Effect.promise(() => import('#game/still.ts')),
			still => {
				still.holdStill(room, play)
			}
		)
		return
	}
	// Another app may take the graphics chip away. Soon after opening it would only happen again; later the page opens anew once it is looked at.
	const early = performance.now() + 8000
	canvas.addEventListener('webglcontextlost', () => {
		play.stop()
		if (performance.now() < early) {
			document.body.classList.add('failed')
			return
		}
		if (!document.hidden) {
			keep(room)
			location.reload()
			return
		}
		document.addEventListener('visibilitychange', () => {
			if (document.hidden) return
			keep(room)
			location.reload()
		})
	})
	again?.addEventListener('click', () => {
		again.blur()
		play.hands.again()
	})
	play.listen()
	play.start()
	const isSeen = Stream.fromEventListener(document, 'visibilitychange').pipe(
		Stream.prepend([undefined]),
		Stream.map(() => !document.hidden),
		Stream.changes
	)
	yield* room.play(SignalClient.layer, isSeen, renew)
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
