import './styles.css'

import {Effect, Filter, Function, Layer, MutableRef, Number, Option, Predicate, Schema, Stream} from 'effect'

import {Command, Component, Head, Mount} from 'effect/ui'

import '@deslop/components/web/fonts.css'
import {mountWeb} from '@deslop/components/web/page'
import {addPageTelemetry, enableOfflineShell} from '@deslop/runtime/web/client'

import {PortfolioRoute} from '#app'

import {CvScreen} from '#cv/screen.ts'

const Print = Command.make('Portfolio/Print', {args: {}}, () => Effect.sync(() => print()))

function readViewport() {
	return {height: innerHeight, width: innerWidth}
}

function profileScroll(page: HTMLElement) {
	return {height: page.clientHeight, top: page.scrollTop, width: page.clientWidth}
}

const KeepContactCvVisible = Mount.makeStream('Portfolio/KeepContactCvVisible', {}, (page: HTMLElement) => {
	const narrow = matchMedia('(width < 640px)')
	const frame = MutableRef.make({...profileScroll(page), atBottom: false, narrow: narrow.matches})
	return Stream.fromEventListener<Event>(page, 'scroll', {passive: true}).pipe(
		Stream.merge(Stream.fromEventListener<Event>(window, 'resize')),
		Stream.tap(event =>
			Effect.sync(() => {
				const previous = MutableRef.get(frame)
				if (event.type === 'resize') {
					if (previous.atBottom && !previous.narrow && narrow.matches) {
						const cv = page.querySelector('#contact-cv')
						const footer = page.querySelector('footer')
						if (Predicate.isNotNull(cv) && Predicate.isNotNull(footer)) {
							const covered = cv.getBoundingClientRect().bottom - footer.getBoundingClientRect().top
							if (covered > 0) page.scrollBy(0, Math.ceil(covered + 1))
						}
					}
					MutableRef.set(frame, {...profileScroll(page), atBottom: previous.atBottom, narrow: narrow.matches})
					return
				}
				const next = profileScroll(page)
				// Resizing can scroll the page without the reader asking to leave the bottom.
				if (next.width !== previous.width || next.height !== previous.height || next.top === previous.top) return
				const atBottom = page.scrollHeight - next.height - next.top <= 1
				MutableRef.set(frame, {...next, atBottom, narrow: narrow.matches})
			})
		),
		Stream.drain
	)
})

const motion = Stream.suspend(() => {
	const reduced = matchMedia('(prefers-reduced-motion: reduce)')
	return Stream.fromEventListener(document, 'visibilitychange').pipe(
		Stream.merge(Stream.fromEventListener(reduced, 'change')),
		Stream.prepend([undefined]),
		Stream.map(() => !document.hidden && !reduced.matches)
	)
})

// The host has no pointermove event; a swipe scrolls instead of painting a trail.
const pointerPositions = Stream.fromEventListener<PointerEvent>(document, 'pointermove', {passive: true}).pipe(
	Stream.filterMap(
		Filter.fromPredicateOption(event => {
			if (event.pointerType === 'touch' || !(event.target instanceof Element)) return Option.none()
			return Option.map(Option.fromNullishOr(event.target.closest<HTMLElement>('#portfolio-page')), page => ({
				event,
				page
			}))
		})
	),
	// The drawn own cursor follows these variables without waiting for a render.
	Stream.tap(move =>
		Effect.sync(() => {
			move.page.style.setProperty('--pointer-x', `${move.event.clientX}px`)
			move.page.style.setProperty('--pointer-y', `${move.event.clientY}px`)
		})
	),
	Stream.filterMap(
		Filter.fromPredicateOption(move => {
			const size = readViewport()
			if (size.width === 0 || size.height === 0) return Option.none()
			return Option.some({
				x: Number.clamp(move.event.clientX / size.width, {maximum: 0.999999, minimum: 0}),
				y: Number.clamp(move.event.clientY / size.height, {maximum: 0.999999, minimum: 0})
			})
		})
	)
)

// The page owns this app for its whole life.
Effect.gen(function* () {
	const root = document.getElementById('root')
	if (Predicate.isNull(root)) return yield* Effect.die('Portfolio has no mount element')

	yield* Effect.forkScoped(enableOfflineShell(['/', '/cv']))

	const route = Option.getOrElse(PortfolioRoute.parse(location.pathname), () => PortfolioRoute.Home())
	// The public profile is the start screen; the printable CV opens without loading the public presence client.
	if (PortfolioRoute.isAnyOf(['Cv'])(route)) {
		const [drawing] = yield* Effect.all(
			[Effect.promise(() => import('#cv/view.ts')), Effect.promise(() => import('./cv-fonts.css'))],
			{concurrency: 'unbounded'}
		)
		return yield* Layer.launch(
			mountWeb(
				elements =>
					Component.withElements(elements)({
						message: Schema.Literal('Print'),
						model: Schema.Void,
						name: 'PortfolioCV'
					}).make({
						head: () => [Head.title(CvScreen.title)],
						init: Function.constUndefined,
						update: $ => $.run(Command.asNoop(Print.make({}))),
						view: drawing.WebCv
					}),
				{},
				root
			)
		)
	}
	// Only the presence client sends telemetry: the printable CV stays without it.
	yield* Effect.sync(() => addPageTelemetry('@deslop/portfolio'))
	return yield* Effect.flatMap(
		Effect.promise(() => import('#presence/view.ts')),
		view =>
			Layer.launch(
				mountWeb(
					elements =>
						view.ProfilePage(
							elements,
							{
								motion,
								pointer: pointerPositions,
								resize: Stream.map(Stream.fromEventListener(window, 'resize'), readViewport),
								viewport: readViewport
							},
							KeepContactCvVisible({})
						),
					{},
					root
				)
			)
	)
}).pipe(Layer.effectDiscard, Layer.launch, Effect.runFork)
