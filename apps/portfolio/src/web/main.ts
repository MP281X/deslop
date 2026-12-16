import {
	Array,
	Effect,
	Filter,
	Function,
	Layer,
	MutableRef,
	Number,
	Option,
	Predicate,
	Schema,
	Stream,
	Struct
} from 'effect'

import {Command, Component, Head, Mount} from 'effect/ui'

import '@deslop/components/web/fonts.css'
import '@deslop/components/web/portfolio.css'
import {mountWeb} from '@deslop/components/web/page'
import {addPageTelemetry, enableOfflineShell} from '@deslop/runtime/web/client'

import {PortfolioRoute} from '#app'

import {CvScreen} from '#cv/screen.ts'
import {roomPosition} from '#presence/shared.ts'

const Print = Command.make('Portfolio/Print', {args: {}}, () => Effect.sync(() => print()))

function readViewport() {
	return {height: innerHeight, width: innerWidth}
}

function profileScroll(page: HTMLElement) {
	return {height: page.clientHeight, top: page.scrollTop, width: page.clientWidth}
}

// An installed page on the Duo draws under the system column beside it, where the iPhone apps keep their toolbar, so Print moves there; a browser, or a phone's matching notch insets, has no column.
function markSystemColumn(page: HTMLElement) {
	const bounds = page.getBoundingClientRect()
	document.documentElement.toggleAttribute('data-system-column', innerWidth - bounds.right - bounds.left >= 44)
}

const KeepContactCvVisible = Mount.makeStream('Portfolio/KeepContactCvVisible', {}, (page: HTMLElement) => {
	const narrow = matchMedia('(width < 640px)')
	const frame = MutableRef.make({...profileScroll(page), atBottom: false, narrow: narrow.matches})
	markSystemColumn(page)
	return Stream.fromEventListener<Event>(page, 'scroll', {passive: true}).pipe(
		Stream.merge(Stream.fromEventListener<Event>(window, 'resize')),
		Stream.tap(event =>
			Effect.sync(() => {
				const previous = MutableRef.get(frame)
				if (event.type === 'resize') {
					markSystemColumn(page)
					if (previous.atBottom && !previous.narrow && narrow.matches) {
						const cv = page.querySelector('#contact-cv')
						const footer = page.querySelector('footer')
						if (Predicate.isNotNull(cv) && Predicate.isNotNull(footer)) {
							const covered = cv.getBoundingClientRect().bottom - footer.getBoundingClientRect().top
							if (covered > 0) page.scrollBy(0, Math.ceil(Number.increment(covered)))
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

// A mouse or pen moves the cursor by hovering. The browser cancels a touch's pointer once it pans, so a finger is read from touches instead.
const hovers = Stream.fromEventListener<PointerEvent>(document, 'pointermove', {passive: true}).pipe(
	Stream.filter(event => event.pointerType !== 'touch'),
	Stream.map(event => ({points: [{clientX: event.clientX, clientY: event.clientY}], target: event.target}))
)

// A finger moves the cursor while it touches the page, through the scroll it starts: passive touch events keep arriving without holding the scroll back.
const touches = Stream.fromEventListener<TouchEvent>(document, 'touchstart', {passive: true}).pipe(
	Stream.merge(Stream.fromEventListener<TouchEvent>(document, 'touchmove', {passive: true})),
	Stream.map(event => ({
		points: Array.map(Array.fromIterable(event.touches), touch => ({clientX: touch.clientX, clientY: touch.clientY})),
		target: event.target
	}))
)

const pointerPositions = hovers.pipe(
	Stream.merge(touches),
	Stream.filterMap(
		Filter.fromPredicateOption(input => {
			if (!(input.target instanceof Element)) return Option.none()
			const page = input.target.closest<HTMLElement>('#portfolio-page')
			const point = Option.getOrUndefined(Array.head(input.points))
			if (Predicate.isNull(page) || Predicate.isUndefined(point)) return Option.none()
			return Option.map(roomPosition(input.points, readViewport()), position => ({page, point, position}))
		})
	),
	// The drawn own cursor follows these variables without waiting for a render.
	Stream.tap(move =>
		Effect.sync(() => {
			move.page.style.setProperty('--pointer-x', `${move.point.clientX}px`)
			move.page.style.setProperty('--pointer-y', `${move.point.clientY}px`)
		})
	),
	Stream.map(Struct.get('position'))
)

// The page owns this app for its whole life.
Effect.gen(function* () {
	const root = document.getElementById('root')
	if (Predicate.isNull(root)) return yield* Effect.die('Portfolio has no mount element')

	yield* Effect.forkScoped(enableOfflineShell(['/', '/cv']))

	const route = Option.getOrElse(PortfolioRoute.parse(location.pathname), () => PortfolioRoute.Home())
	// The public profile is the start screen; the printable CV opens without loading the public presence client.
	if (PortfolioRoute.isAnyOf(['Cv'])(route)) {
		const drawing = yield* Effect.promise(() => import('#cv/view.ts'))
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
