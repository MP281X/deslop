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

import {AtomRegistry} from 'effect/reactivity'
import {Command, Component, Head, Subscription} from 'effect/ui'

import '@deslop/components/web/system.css'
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

const pointerPositions = hovers.pipe(
	Stream.merge(touches),
	// Only the profile shares a cursor; the visitor's own pointer stays the system's.
	Stream.filterMap(
		Filter.fromPredicateOption(input =>
			input.target instanceof Element && Predicate.isNotNull(input.target.closest('#portfolio-page'))
				? roomPosition(input.points, readViewport())
				: Option.none()
		)
	)
)

const resizes = Stream.map(Stream.fromEventListener(window, 'resize'), readViewport)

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

// The page owns this app for its whole life.
Effect.gen(function* () {
	const root = document.getElementById('root')
	if (Predicate.isNull(root)) return yield* Effect.die('Portfolio has no mount element')

	yield* Effect.forkScoped(enableOfflineShell(['/', '/cv']))

	const route = Option.getOrElse(PortfolioRoute.parse(location.pathname), () => PortfolioRoute.Home())
	// The public profile is the start screen; the printable CV joins the room without a cursor, so its reader counts and a print is told.
	if (PortfolioRoute.isAnyOf(['Cv'])(route)) {
		const drawing = yield* Effect.promise(() => import('#cv/view.ts'))
		return yield* Layer.launch(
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
	}
	// Only the presence client sends telemetry: the printable CV stays without it.
	yield* Effect.sync(() => addPageTelemetry('@deslop/portfolio'))
	return yield* Effect.flatMap(
		Effect.promise(() => import('#presence/view.ts')),
		view =>
			Layer.launch(
				mountPublicWeb(
					elements =>
						view.ProfilePage(elements, {
							pointer: pointerPositions,
							resize: resizes,
							viewport: readViewport,
							visit: visitReports('profile')
						}),
					{},
					root
				)
			)
	)
}).pipe(Layer.effectDiscard, Layer.launch, Effect.runFork)
