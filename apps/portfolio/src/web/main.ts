import {
	Array,
	Effect,
	Exit,
	Function,
	Layer,
	MutableRef,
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

import {SecureRandom} from 'effect/crypto'
import type {Renderer} from 'effect/ui'

import {showPublicWeb} from '@deslop/components/web/page'
import {addPageTelemetry, enableOfflineShell} from '@deslop/runtime/web/client'

import {Commits} from '#commits/shared.ts'
import {GUEST_COOKIE} from '#presence/contract.ts'
import {roomPosition} from '#presence/shared.ts'
import {PortfolioRoute} from '#profile/shared.ts'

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

const resizes = Stream.fromEventListener(window, 'resize')

const pointerEnds = Stream.mergeAll(
	[
		Stream.fromEventListener(document, 'touchend'),
		Stream.fromEventListener(document, 'touchcancel'),
		Stream.fromEventListener(document.documentElement, 'pointerleave'),
		Stream.fromEventListener(window, 'blur'),
		resizes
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
		Option.liftPredicate(event.target, target => target instanceof Element),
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
				if (path === location.pathname) return
				// How far down the page stands, for Back.
				history.replaceState(document.querySelector('main')?.scrollTop, '')
				history.pushState(undefined, '', path)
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

// The apps' newest commits, which the build wrote into the document.
const commits = pipe(
	Option.fromNullishOr(document.querySelector('#portfolio-commits')),
	Option.flatMap(script => Schema.decodeOption(Commits)(script.textContent)),
	Option.getOrElse(() => [])
)

// Telemetry joins once, with the first profile: the printable CV opened on its own stays without it.
const telemetryAdded = MutableRef.make(false)

// The CV's reader joins the room without a cursor; a failed load leaves the CV as it is.
const beacon = Stream.unwrap(
	Effect.promise(() => import('#presence/screen.ts')).pipe(
		Effect.map(Struct.get('beacon')),
		Effect.catchCause(cause => Effect.as(Effect.logWarning('The CV beacon did not load', cause), Stream.empty))
	)
)

// A route's page in `root`: the printable CV, or the public profile.
function pageIn(root: HTMLElement, route: PortfolioRoute, state: Option.Option<Renderer.State>) {
	if (PortfolioRoute.isAnyOf(['Cv'])(route)) {
		return Effect.map(
			Effect.promise(() => import('#cv/view.ts')),
			cv => showPublicWeb(elements => cv.CvDocument(elements, {beacon}), root, state)
		)
	}
	return Effect.map(
		Effect.promise(() => import('#presence/view.ts')),
		profile => {
			if (!MutableRef.getAndSet(telemetryAdded, true)) addPageTelemetry('@deslop/portfolio')
			return showPublicWeb(
				elements =>
					profile.ProfilePage(elements, {commits, motion, pointer: pointerPositions, resizes, viewport: readViewport}),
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
	shown.root.after(root)
	yield* Layer.buildWithScope(page, scope)
	shown.root.remove()
	root.id = shown.root.id
	root.removeAttribute('style')
	// The keyboard and a screen reader go on in the new page, and Back finds it where it was left.
	const main = root.querySelector('main')
	main?.focus({preventScroll: true})
	main?.scrollTo(0, Option.getOrElse(Schema.decodeUnknownOption(Schema.Finite)(history.state), Function.constant(0)))
	if (Option.isSome(shown.scope)) yield* Scope.close(shown.scope.value, Exit.void)
	return {root, scope: Option.some(scope)}
})

// The page owns this app for its whole life: a link between the profile and the CV swaps the page in place, without loading the site again.
Effect.gen(function* () {
	const root = document.getElementById('root')
	if (Predicate.isNull(root)) return yield* Effect.die('Portfolio has no mount element')

	// Every tab of a browser is one guest until it closes. The word opens nothing, and one that blocks cookies is a guest per connection.
	if (!String.includes(document.cookie, `${GUEST_COOKIE}=`)) {
		const guest = yield* (yield* SecureRandom.SecureRandom).uuidV4()
		// oxlint-disable-next-line unicorn/no-document-cookie -- Safari before 18.4 has no cookieStore.
		document.cookie = `${GUEST_COOKIE}=${guest}; path=/; samesite=strict; secure`
	}
	yield* Effect.forkScoped(enableOfflineShell(['/', '/cv']))
	yield* routes.pipe(
		Stream.changesWith((one, other) => one._tag === other._tag),
		Stream.runFoldEffect(Function.constant<Shown>({root, scope: Option.none()}), turnTo)
	)
}).pipe(Layer.effectDiscard, Layer.provide(SecureRandom.layerWebCrypto), Layer.launch, Effect.runFork)
