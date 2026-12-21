import type {Record} from 'effect'
import {
	Array,
	Effect,
	Exit,
	Function,
	Layer,
	MutableRef,
	Number,
	HashSet,
	Option,
	Predicate,
	Queue,
	Schema,
	Scope,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import type {Renderer} from 'effect/ui'

// The public page is a document of its own: the shared tokens, fonts and symbols under its own sheet, never the house shell's controls.
import '@deslop/components/web/tokens.css'
import '@deslop/components/web/fonts.css'
import '@deslop/components/web/icon.css'
import '@deslop/components/web/portfolio.css'
import '@deslop/components/web/portfolio-cv.css'
import {showPublicWeb} from '@deslop/components/web/portfolio'
import {addPageTelemetry, enableOfflineShell} from '@deslop/runtime/web/client'

import {PortfolioRoute} from '#app'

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

export type ServedState = typeof ServedState.Type
// A page's state as the server wrote it into the document.
export const ServedState = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown))

// The page on screen: its root, and what closes it.
type Shown = {readonly root: HTMLElement; readonly scope: Option.Option<Scope.Closeable>}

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

// Whether the page on screen printed, noted from the start so a print before the room answers still counts; each page starts its own visit.
const printed = MutableRef.make(false)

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
			})
		),
		Stream.merge(
			Stream.map(Stream.fromEventListener(window, 'popstate'), () =>
				Option.getOrElse(PortfolioRoute.parse(location.pathname), () => PortfolioRoute.Home())
			)
		)
	)
)

// The state the server drew this address with, which only the first page takes over.
const served = pipe(
	Option.fromNullishOr(document.querySelector(`#portfolio-state[data-path="${CSS.escape(location.pathname)}"]`)),
	Option.flatMap(script => Schema.decodeOption(ServedState)(script.textContent)),
	MutableRef.make<Option.Option<Renderer.State>>
)

// Telemetry joins once, with the first profile: the printable CV opened on its own stays without it.
const telemetryAdded = MutableRef.make(false)

// The CV's reader counts and a print is told, through a room joined without a cursor; a failed load leaves the CV as it is.
const beacon = Stream.unwrap(
	Effect.promise(() => import('#presence/screen.ts')).pipe(
		Effect.map(presence => presence.beacon(visitReports('cv'))),
		Effect.catchCause(cause => Effect.as(Effect.logWarning('The CV beacon did not load', cause), Stream.empty))
	)
)

// A route's page in `root`: the printable CV, or the public profile.
function pageIn(root: HTMLElement, route: PortfolioRoute, state: Option.Option<Renderer.State>) {
	if (PortfolioRoute.isAnyOf(['Cv'])(route)) {
		return Effect.map(
			Effect.promise(() => import('#cv/view.ts')),
			cv => showPublicWeb(elements => cv.CvDocument(elements, {beacon}), {}, root, state)
		)
	}
	return Effect.map(
		Effect.promise(() => import('#presence/view.ts')),
		profile => {
			if (!MutableRef.getAndSet(telemetryAdded, true)) addPageTelemetry('@deslop/portfolio')
			return showPublicWeb(
				elements =>
					profile.ProfilePage(elements, {
						motion,
						pointer: pointerPositions,
						viewport: readViewport,
						visit: visitReports('profile')
					}),
				{},
				root,
				state
			)
		}
	)
}

// Takes over the page the server drew, or draws the next one out of sight in a root of its own and only then drops the one before, so no blank frame shows between them.
const turnTo = Effect.fnUntraced(function* (shown: Shown, route: PortfolioRoute) {
	const scope = yield* Scope.make()
	const state = MutableRef.getAndSet(served, Option.none())
	if (Option.isSome(state) || !shown.root.hasChildNodes()) {
		yield* Layer.buildWithScope(yield* pageIn(shown.root, route, state), scope)
		return {root: shown.root, scope: Option.some(scope)}
	}
	const root = document.createElement('div')
	root.className = shown.root.className
	root.style.cssText = 'position:absolute;inset:0;visibility:hidden'
	const page = yield* Effect.onError(pageIn(root, route, state), () =>
		Effect.sync(() => Option.isSome(shown.scope) && location.reload())
	)
	MutableRef.set(printed, false)
	shown.root.after(root)
	yield* Layer.buildWithScope(page, scope)
	shown.root.remove()
	root.id = shown.root.id
	root.removeAttribute('style')
	if (Option.isSome(shown.scope)) yield* Scope.close(shown.scope.value, Exit.void)
	return {root, scope: Option.some(scope)}
})

// The page owns this app for its whole life: a link between the profile and the CV swaps the page in place, without loading the site again.
Effect.gen(function* () {
	const root = document.getElementById('root')
	if (Predicate.isNull(root)) return yield* Effect.die('Portfolio has no mount element')

	yield* Effect.forkScoped(enableOfflineShell(['/', '/cv']))
	yield* pipe(
		Stream.fromEventListener(window, 'beforeprint'),
		Stream.runForEach(() => Effect.sync(() => MutableRef.set(printed, true))),
		Effect.forkScoped
	)
	yield* routes.pipe(
		Stream.changesWith((one, other) => one._tag === other._tag),
		Stream.runFoldEffect(Function.constant<Shown>({root, scope: Option.none()}), turnTo)
	)
}).pipe(Layer.effectDiscard, Layer.launch, Effect.runFork)
