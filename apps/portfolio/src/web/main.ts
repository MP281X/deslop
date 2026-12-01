import './styles.css'

import {Command, Head} from '@effect/ui'
import {BrowserHost, Html} from '@effect/ui/html'

import {Effect, Filter, Function, Layer, Number, Option, Predicate, Schema, Stream} from 'effect'

import {enableOfflineShell} from '@deslop/runtime/web/client'

import {PortfolioRoute} from '#app'
import {portfolioView} from '#view'

import {CvScreen} from '#cv/screen.ts'

const Print = Command.make('Portfolio/Print', {args: {}}, () => Effect.sync(() => print()))

function readViewport() {
	return {height: innerHeight, width: innerWidth}
}

// The host has no pointermove event; a swipe scrolls instead of painting a trail.
const pointerPositions = Stream.filterMap(
	Stream.fromEventListener<PointerEvent>(document, 'pointermove', {passive: true}),
	Filter.fromPredicateOption(event => {
		if (event.pointerType === 'touch' || !(event.target instanceof Element)) return Option.none()
		const page = event.target.closest<HTMLElement>('#portfolio-page')
		if (Predicate.isNull(page)) return Option.none()
		page.style.setProperty('--pointer-x', `${event.clientX}px`)
		page.style.setProperty('--pointer-y', `${event.clientY}px`)
		const size = readViewport()
		if (size.width === 0 || size.height === 0) return Option.none()
		return Option.some({
			x: Number.clamp(event.clientX / size.width, {maximum: 0.999999, minimum: 0}),
			y: Number.clamp(event.clientY / size.height, {maximum: 0.999999, minimum: 0})
		})
	})
)

// eslint-disable-next-line eslint/no-restricted-properties -- BrowserHost owns a page-lifetime scope.
Effect.runFork(
	Effect.scoped(
		Effect.gen(function* () {
			const root = document.getElementById('root')
			if (Predicate.isNull(root)) return yield* Effect.die('Portfolio has no mount element')

			yield* Effect.forkScoped(enableOfflineShell(['/', '/cv']))

			// The printable CV opens without loading the public presence client.
			return yield* portfolioView(
				Option.getOrElse(PortfolioRoute.parse(location.pathname), () => PortfolioRoute.Home()),
				{
					cv: () =>
						Effect.gen(function* () {
							const drawing = yield* Effect.promise(() => import('#cv/view.ts'))
							const Cv = Html.component({
								message: Schema.Literal('Print'),
								model: Schema.Void,
								name: 'PortfolioCV'
							}).make({
								head: () => [Head.title(CvScreen.title)],
								init: Function.constUndefined,
								update: $ => $.run(Command.asNoop(Print.make({}))),
								view: drawing.WebCv
							})
							return yield* Layer.launch(BrowserHost.mount(Cv, {}, root))
						}),
					profile: () =>
						Effect.flatMap(
							Effect.promise(() => import('#presence/view.ts')),
							view =>
								Layer.launch(
									BrowserHost.mount(
										view.ProfilePage({
											pointer: pointerPositions,
											resize: Stream.map(Stream.fromEventListener(window, 'resize'), readViewport),
											viewport: readViewport
										}),
										{},
										root
									)
								)
						)
				}
			)
		})
	)
)
