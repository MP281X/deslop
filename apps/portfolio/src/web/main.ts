import type {Record} from 'effect'
import {
	Array,
	Effect,
	Filter,
	Function,
	Layer,
	MutableRef,
	Number,
	HashSet,
	Option,
	Predicate,
	Schema,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {Command, Component, Head, Mount} from 'effect/ui'

import '@deslop/components/web/system.css'
import '@deslop/components/web/portfolio.css'
import {mountPublicWeb} from '@deslop/components/web/page'
import {addPageTelemetry, enableOfflineShell} from '@deslop/runtime/web/client'

import {PortfolioRoute} from '#app'

import {CvScreen} from '#cv/screen.ts'
import {type ReferrerSite, VisitReport} from '#presence/contract.ts'
import {roomPosition} from '#presence/shared.ts'
import {ProfileScreen, SectionName} from '#profile/shared.ts'

// Sites a visitor may arrive from, by a piece of their host. Only the site's name leaves the browser, never the address.
const REFERRER_SITES = [
	{host: /(?:^|\.)(?:linkedin\.com|lnkd\.in)$/u, site: 'LinkedIn'},
	{host: /(?:^|\.)github\.com$/u, site: 'GitHub'},
	{host: /(?:^|\.)google\.[a-z.]+$/u, site: 'Google'},
	{host: /(?:^|\.)bing\.com$/u, site: 'Bing'},
	{host: /(?:^|\.)duckduckgo\.com$/u, site: 'DuckDuckGo'},
	{host: /(?:^|\.)(?:x\.com|twitter\.com|t\.co)$/u, site: 'X'},
	{host: /(?:^|\.)reddit\.com$/u, site: 'Reddit'}
] satisfies readonly {readonly host: RegExp; readonly site: ReferrerSite}[]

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

const resizes = Stream.fromEventListener(window, 'resize').pipe(
	// Drop stale pixel overrides so the drawn own cursor falls back to its scaled room coordinates after a resize.
	Stream.tap(() =>
		Effect.sync(() => {
			const page = document.getElementById('portfolio-page')
			if (Predicate.isNull(page)) return
			page.style.removeProperty('--pointer-x')
			page.style.removeProperty('--pointer-y')
		})
	),
	Stream.map(readViewport)
)

// The visit's own readings, every fifteen seconds: seconds each section was at least half in view while the page showed, whether the printable CV was opened or the page printed, and a phone or a computer.
const visitReports = Stream.suspend(() => {
	const seconds = {contact: 0, education: 0, experience: 0, profile: 0, projects: 0, skills: 0} satisfies Record<
		SectionName,
		number
	>
	const showing = MutableRef.make(HashSet.empty<SectionName>())
	const flags = MutableRef.make({opened: false, printed: false})
	const observer = new IntersectionObserver(
		entries => {
			for (const entry of entries) {
				for (const name of Option.toArray(
					Schema.decodeUnknownOption(SectionName)(entry.target.getAttribute('aria-label'))
				)) {
					MutableRef.update(showing, entry.isIntersecting ? HashSet.add(name) : HashSet.remove(name))
				}
			}
		},
		{threshold: 0.5}
	)
	for (const section of document.querySelectorAll('section[aria-label]')) observer.observe(section)
	const device: VisitReport['device'] =
		matchMedia('(pointer: coarse)').matches && innerWidth < 900 ? 'phone' : 'computer'
	const referrer = pipe(
		Option.liftPredicate(document.referrer, String.isNonEmpty),
		Option.flatMap(Option.liftThrowable(address => new URL(address).hostname)),
		Option.filter(host => host !== location.hostname),
		Option.map(host =>
			pipe(
				REFERRER_SITES,
				Array.findFirst(entry => entry.host.test(host)),
				Option.match({onNone: Function.constant<ReferrerSite>('another site'), onSome: Struct.get('site')})
			)
		)
	)
	return Stream.mergeAll(
		[
			Stream.tick('15 seconds'),
			Stream.fromEventListener<MouseEvent>(document, 'click').pipe(
				Stream.filter(
					event =>
						event.target instanceof Element &&
						Predicate.isNotNull(event.target.closest(`a[href="${ProfileScreen.cvPath}"]`))
				),
				Stream.tap(() => Effect.sync(() => MutableRef.update(flags, Struct.assign({opened: true})))),
				Stream.drain
			),
			Stream.fromEventListener(window, 'beforeprint').pipe(
				Stream.tap(() => Effect.sync(() => MutableRef.update(flags, Struct.assign({printed: true})))),
				Stream.drain
			),
			Stream.tick('1 second').pipe(
				Stream.filter(() => !document.hidden),
				Stream.tap(() =>
					Effect.sync(() => {
						for (const name of MutableRef.get(showing)) seconds[name] = Number.increment(seconds[name])
					})
				),
				Stream.drain
			)
		],
		{concurrency: 'unbounded'}
	).pipe(
		Stream.map(() => VisitReport.make({...MutableRef.get(flags), device, referrer, sections: {...seconds}})),
		Stream.ensuring(Effect.sync(() => observer.disconnect()))
	)
})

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
			mountPublicWeb(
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
				mountPublicWeb(
					elements =>
						view.ProfilePage(
							elements,
							{motion, pointer: pointerPositions, resize: resizes, viewport: readViewport, visit: visitReports},
							KeepContactCvVisible({})
						),
					{},
					root
				)
			)
	)
}).pipe(Layer.effectDiscard, Layer.launch, Effect.runFork)
