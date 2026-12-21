import type {Record} from 'effect'
import {
	Array,
	Effect,
	Function,
	Layer,
	MutableRef,
	Number,
	HashSet,
	Option,
	Predicate,
	Queue,
	Schema,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {AtomRegistry} from 'effect/reactivity'
import {Command, Component, Head, Subscription} from 'effect/ui'

// The public page is a document of its own: the shared tokens, fonts and symbols under its own sheet, never the house shell's controls.
import '@deslop/components/web/tokens.css'
import '@deslop/components/web/fonts.css'
import '@deslop/components/web/icon.css'
import '@deslop/components/web/portfolio.css'
import {mountPublicWeb} from '@deslop/components/web/page'
import {addPageTelemetry, enableOfflineShell} from '@deslop/runtime/web/client'

import {PortfolioRoute} from '#app'

import {CvScreen} from '#cv/screen.ts'
import {type Page, type ReferrerSite, ReadPart, VisitReport} from '#presence/contract.ts'
import {roomPosition} from '#presence/shared.ts'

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

const pointerEnds = Stream.mergeAll(
	[
		Stream.fromEventListener(document, 'touchend'),
		Stream.fromEventListener(document, 'touchcancel'),
		Stream.fromEventListener(document.documentElement, 'pointerleave'),
		Stream.fromEventListener(window, 'blur'),
		Stream.fromEventListener(window, 'resize')
	],
	{concurrency: 'unbounded'}
)

// A new contact starts a fresh trail instead of drawing across the gap between taps.
const pointerPositions = hovers.pipe(
	Stream.merge(touches),
	Stream.map(input =>
		input.target instanceof Element && Predicate.isNotNull(input.target.closest('#portfolio-page'))
			? roomPosition(input.points, readViewport())
			: Option.none()
	),
	Stream.merge(Stream.map(pointerEnds, () => Option.none()))
)

const motion = Stream.suspend(() => {
	const reduced = matchMedia('(prefers-reduced-motion: reduce)')
	return Stream.fromEventListener(document, 'visibilitychange').pipe(
		Stream.merge(Stream.fromEventListener(reduced, 'change')),
		Stream.prepend([undefined]),
		Stream.map(() => !document.hidden && !reduced.matches)
	)
})

// The visit's own readings, every fifteen seconds and as soon as the page prints: seconds each section of the profile was at least half in view, or the CV shown, while the page showed, whether it printed, and a phone or a computer.
function visitReports(page: Page) {
	return Stream.suspend(() => {
		const seconds = {
			cv: 0,
			education: 0,
			experience: 0,
			languages: 0,
			profile: 0,
			projects: 0,
			skills: 0
		} satisfies Record<ReadPart, number>
		const showing = MutableRef.make(HashSet.fromIterable<ReadPart>(page === 'cv' ? ['cv'] : []))
		const printed = MutableRef.make(false)
		const observer = new IntersectionObserver(
			entries => {
				for (const entry of entries) {
					for (const name of Option.toArray(
						Schema.decodeUnknownOption(ReadPart)(entry.target.getAttribute('data-section'))
					)) {
						MutableRef.update(showing, entry.isIntersecting ? HashSet.add(name) : HashSet.remove(name))
					}
				}
			},
			{threshold: 0.5}
		)
		for (const section of document.querySelectorAll('[data-section]')) observer.observe(section)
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
				Stream.fromEventListener(window, 'beforeprint').pipe(
					Stream.tap(() => Effect.sync(() => MutableRef.set(printed, true))),
					Stream.map(Function.constVoid)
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
			Stream.map(() => VisitReport.make({device, printed: MutableRef.get(printed), referrer, sections: {...seconds}})),
			Stream.ensuring(Effect.sync(() => observer.disconnect()))
		)
	})
}

// A press on a link to the profile or the CV, with no modifier and no new tab: the route it asks for.
function linkedRoute(event: MouseEvent) {
	if (
		event.defaultPrevented ||
		event.button !== 0 ||
		event.metaKey ||
		event.ctrlKey ||
		event.shiftKey ||
		event.altKey
	) {
		return Option.none()
	}
	return pipe(
		Option.liftPredicate(event.target, (target): target is Element => target instanceof Element),
		Option.flatMapNullishOr(target => target.closest<HTMLAnchorElement>('a[href]')),
		Option.filter(link => String.isEmpty(link.target)),
		Option.map(link => new URL(link.href)),
		Option.filter(address => address.origin === location.origin),
		Option.flatMap(address => PortfolioRoute.parse(address.pathname)),
		Option.map(route => {
			event.preventDefault()
			return route
		})
	)
}

// The routes the page shows: the first from the address, then each link to the other page, pushed in place, and each Back or Forward.
const routes = Stream.concat(
	Stream.sync(() => Option.getOrElse(PortfolioRoute.parse(location.pathname), () => PortfolioRoute.Home())),
	pipe(
		// The listener reads the press as it dispatches, so its preventDefault keeps the browser from loading the page.
		Stream.callback<PortfolioRoute>(queue => {
			function pressed(event: MouseEvent) {
				Option.map(linkedRoute(event), route => Queue.offerUnsafe(queue, route))
			}
			return Effect.acquireRelease(
				Effect.sync(() => document.addEventListener('click', pressed)),
				() => Effect.sync(() => document.removeEventListener('click', pressed))
			)
		}),
		Stream.tap(route =>
			Effect.sync(() => {
				const path = PortfolioRoute.print(route)
				if (path !== location.pathname) history.pushState(undefined, '', path)
				scrollTo(0, 0)
			})
		),
		Stream.merge(
			Stream.map(Stream.fromEventListener(window, 'popstate'), () =>
				Option.getOrElse(PortfolioRoute.parse(location.pathname), () => PortfolioRoute.Home())
			)
		)
	)
)

// Telemetry joins once, with the first profile: the printable CV opened on its own stays without it.
const telemetryAdded = MutableRef.make(false)

// One page drawn in the root: the printable CV, which joins the room without a cursor so its reader counts and a print is told, or the public profile.
function drawPage(root: HTMLElement, route: PortfolioRoute) {
	root.replaceChildren()
	if (PortfolioRoute.isAnyOf(['Cv'])(route)) {
		return Effect.flatMap(
			Effect.promise(() => import('#cv/view.ts')),
			drawing =>
				Layer.launch(
					mountPublicWeb(
						elements =>
							pipe(
								Component.withElements(elements)({
									message: Schema.Literal('Print'),
									model: Schema.Void,
									name: 'PortfolioCV'
								}).make({
									head: () => [Head.title(CvScreen.title)],
									init: Function.constUndefined,
									// The sheet never waits for the beacon: it loads once the CV is up, and a failed load leaves the CV as it is.
									subscriptions: () => [
										Subscription.make(
											'beacon',
											Stream.unwrap(
												Effect.promise(() => import('#presence/screen.ts')).pipe(
													Effect.map(presence => presence.beacon(visitReports('cv'))),
													Effect.catchCause(cause =>
														Effect.as(Effect.logWarning('The CV beacon did not load', cause), Stream.empty)
													)
												)
											)
										)
									],
									update: $ => $.run(Command.asNoop(Print.make({}))),
									view: drawing.WebCv
								}),
								Component.provide(AtomRegistry.layer)
							),
						{},
						root
					)
				)
		)
	}
	return Effect.gen(function* () {
		if (!MutableRef.getAndSet(telemetryAdded, true)) addPageTelemetry('@deslop/portfolio')
		const view = yield* Effect.promise(() => import('#presence/view.ts'))
		return yield* Layer.launch(
			mountPublicWeb(
				elements =>
					view.ProfilePage(elements, {
						motion,
						pointer: pointerPositions,
						viewport: readViewport,
						visit: visitReports('profile')
					}),
				{},
				root
			)
		)
	})
}

// The page owns this app for its whole life: a link between the profile and the CV swaps the page in place, without loading the site again.
Effect.gen(function* () {
	const root = document.getElementById('root')
	if (Predicate.isNull(root)) return yield* Effect.die('Portfolio has no mount element')

	yield* Effect.forkScoped(enableOfflineShell(['/', '/cv']))
	// The page draws once its two faces are in, which the head preloads, so text never reflows under the reader as they swap in; a slow font gives way after a moment.
	yield* Effect.timeoutOption(
		Effect.all(
			Array.map(['1rem "Geist Variable"', '0.75rem "Geist Mono Variable"'], face =>
				Effect.promise(() => document.fonts.load(face))
			),
			{concurrency: 'unbounded'}
		),
		'800 millis'
	)

	return yield* routes.pipe(
		Stream.changesWith((one, other) => one._tag === other._tag),
		Stream.switchMap(route => Stream.fromEffect(drawPage(root, route))),
		Stream.runDrain
	)
}).pipe(Layer.effectDiscard, Layer.launch, Effect.runFork)
