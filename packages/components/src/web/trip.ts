import './system.css'
import './trip.css'

import {Array, Effect, Function, MutableHashMap, MutableRef, Number, Option, String, Struct, pipe} from 'effect'

import {Component, Mount} from 'effect/ui'
import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {IconButton} from './controls.ts'
import {scrollerOf} from './layout.ts'
import {RowLink} from './menu.ts'

import type {Press} from '#src/shared/model.ts'
import type {Tone} from '#src/shared/tokens.ts'

// The part of the line that is not the open ride's.
const REST = {ink: 'rest'}
// The way from one station to another, walked.
const WALK = {dashed: true, ink: 'rest'}
// How much of a ride may show and still not be the one looked at.
const RIM = 44
// How long after the page last scrolled it still may be under a finger or a wheel.
const SCROLL_MS = 150
// How long after going back the ride that opens is the one gone back to, not one that opens by itself.
const RETURN_MS = 1000

// What a line says, in the colour of what needs a look.
export type RideWords = Option.Option<{readonly text: string; readonly tone: Option.Option<Tone>}>

// A station and its time, with the booked one it is later than.
export type RideStop = {readonly name: string; readonly time: string; readonly was: Option.Option<string>}

// A ride on its day's line, with all it says when it stands open.
export type LineRideOptions = {
	readonly aboard: boolean
	// The time there is to change onto the next ride.
	readonly change: RideWords
	// The ride before it ends at another station.
	readonly elsewhere: boolean
	readonly facts: readonly {
		readonly label: string
		// Not known, or only last seen there, so it stands back.
		readonly quiet: boolean
		// When it was last seen there.
		readonly seenAt: Option.Option<string>
		readonly tone: Option.Option<Tone>
		readonly value: string
	}[]
	readonly from: RideStop
	readonly id: string
	readonly left: RideWords
	readonly note: RideWords
	readonly number: string
	// Travelled, or nobody knows more of it.
	readonly over: boolean
	readonly to: RideStop
}

// Whether this page stands where another day's lines just stood, as the trips travelled do for the ones to come.
const TURNED = MutableRef.make(false)
// How far down each side last stood, by all that stood there then, to go back to.
const LEFT = MutableHashMap.empty<string, readonly number[]>()

// What had the focus went with the ride that opened or closed, or with the page before, so the ride in its place takes it.
function hold(ride: Option.Option<HTMLElement>) {
	// Nobody was reading it yet when the first answer came.
	if (!navigator.userActivation.hasBeenActive) return
	if (document.activeElement === document.body) Option.map(ride, found => found.focus({preventScroll: true}))
}

function idOf(shown: Option.Option<HTMLElement>) {
	return pipe(
		shown,
		Option.flatMapNullishOr(ride => ride.dataset['ride']),
		Option.getOrElse(Function.constant(''))
	)
}

// How far down its side a ride stands.
function topOf(ride: HTMLElement) {
	return ride.getBoundingClientRect().top - scrollerOf(ride).getBoundingClientRect().top
}

// Keeps the open ride at the top and the keyboard on it, and opens its menu by a right click.
const HoldOpenRide = Mount.make('DeslopHoldOpenRide', {}, (lines: HTMLElement) => {
	// With the days that stand beside it.
	const page = lines.closest<HTMLElement>('[data-scroll]') ?? lines
	function opened() {
		return Option.fromNullishOr(lines.querySelector<HTMLElement>('[data-ride][aria-current]'))
	}
	function rideOf(id: string) {
		return Option.fromNullishOr(page.querySelector<HTMLElement>(`[data-ride="${id}"]`))
	}
	const shown = MutableRef.make(opened())
	// How wide the window is, and the ride looked at, which a fold brings to the top.
	const width = MutableRef.make(innerWidth)
	const looked = MutableRef.make(opened())
	// How far down its side it stood, and when the page last scrolled.
	const stood = MutableRef.make(0)
	const moved = MutableRef.make(-SCROLL_MS)
	// Which page this was: a ride that opens at the same address opens by itself.
	const address = MutableRef.make(location.pathname)
	const focused = MutableRef.make(Option.none<HTMLElement>())
	const frame = MutableRef.make(0)
	// When the browser last went back or forward, which returns to where the page stood, and the ride just pressed, which does not.
	const returned = MutableRef.make(-RETURN_MS)
	const pressed = MutableRef.make('')
	function sides() {
		return [scrollerOf(lines), ...page.querySelectorAll('nav')]
	}
	// The window's width, the ride open, and every ride with the side it stands on: with any other, a place kept says nothing.
	function shapeOf() {
		const rides = Array.map(Array.fromIterable(page.querySelectorAll<HTMLElement>('[data-ride]')), ride =>
			lines.contains(ride) ? `${ride.dataset['ride']}` : `beside ${ride.dataset['ride']}`
		)
		return Array.join([`${innerWidth}`, idOf(opened()), ...rides], ' ')
	}
	function keep() {
		MutableHashMap.set(LEFT, shapeOf(), Array.map(sides(), Struct.get('scrollTop')))
	}
	function press(event: Event) {
		keep()
		if (event.target instanceof Element) {
			MutableRef.set(pressed, idOf(Option.fromNullishOr(event.target.closest<HTMLElement>('[data-ride]'))))
		}
	}
	function wentBack() {
		MutableRef.set(returned, performance.now())
	}
	function see(ride: Option.Option<HTMLElement>) {
		MutableRef.set(looked, ride)
		MutableRef.set(stood, Option.match(ride, {onNone: Function.constant(0), onSome: topOf}))
	}
	// The first of its day under the day's date.
	function show(ride: HTMLElement) {
		const start = ride.matches('h2 + *') ? ride.parentElement : ride
		start?.scrollIntoView({behavior: 'instant', block: 'start'})
		see(Option.some(ride))
	}
	function look() {
		const box = scrollerOf(lines).getBoundingClientRect()
		function seen(ride: HTMLElement) {
			const place = ride.getBoundingClientRect()
			return place.bottom > box.top + RIM && place.top < box.bottom - RIM
		}
		// The open one, while it is in sight.
		see(
			pipe(
				opened(),
				Option.filter(seen),
				Option.orElse(() =>
					Array.findFirst(Array.fromIterable(page.querySelectorAll<HTMLElement>('[data-ride]')), seen)
				)
			)
		)
	}
	// Where it stood before with all it shows now, if ever.
	function goBack() {
		const left = MutableHashMap.get(LEFT, shapeOf())
		Option.map(left, tops => Array.forEach(sides(), (side, at) => side.scrollTo({top: tops[at] ?? 0})))
		look()
		return Option.isSome(left)
	}
	function scrolled() {
		if (MutableRef.get(width) !== innerWidth) return
		// What the page scrolled to by itself stands where it was put.
		if (Option.exists(MutableRef.get(looked), ride => topOf(ride) !== MutableRef.get(stood))) {
			MutableRef.set(moved, performance.now())
		}
		keep()
		look()
	}
	const changes = new MutationObserver(() => {
		const found = opened()
		const before = MutableRef.getAndSet(shown, found)
		// Rows that go or come above the ride looked at leave it where it stood, unless the page is being scrolled.
		const at = idOf(MutableRef.get(looked))
		const here = rideOf(at)
		const off = Option.match(here, {onNone: Function.constant(0), onSome: ride => topOf(ride) - MutableRef.get(stood)})
		if (performance.now() - MutableRef.get(moved) >= SCROLL_MS) {
			Option.map(here, ride => scrollerOf(ride).scrollBy({behavior: 'instant', top: off}))
		}
		look()
		// Whoever reads another one is left there when the next ride opens by itself.
		const isReading =
			MutableRef.getAndSet(address, location.pathname) === location.pathname &&
			Option.isSome(here) &&
			at !== idOf(before)
		// The same ride may be drawn anew as others of its day come and go, and the list stays where it is read.
		const same = idOf(before) === idOf(found)
		// Such as a deleted ride's row.
		const lost = Option.exists(MutableRef.get(focused), kept => !kept.isConnected)
		if (same && !lost) return
		const isBack = !same && performance.now() - MutableRef.getAndSet(returned, -RETURN_MS) < RETURN_MS
		const isPressed = MutableRef.getAndSet(pressed, '') === idOf(found) && Option.isSome(found)
		// Gone back to, the page stands as it was left, and the keyboard on the ride that closed.
		const closed = rideOf(idOf(before))
		const isLeft = isBack && !isPressed && goBack()
		if (!same && !isLeft && (isBack || !isReading)) Option.map(found, show)
		hold(
			Option.firstSomeOf([
				Option.filter(closed, () => isLeft),
				found,
				closed,
				Option.fromNullishOr(lines.querySelector<HTMLElement>('[data-ride]'))
			])
		)
	})
	const folds = new ResizeObserver(() => {
		if (MutableRef.getAndSet(width, innerWidth) === innerWidth) return
		MutableHashMap.clear(LEFT)
		const kept = MutableRef.get(looked)
		// The one looked at may stand beside it, on the side that scrolls by itself.
		Option.map(opened(), show)
		pipe(kept, Option.filter(Struct.get('isConnected')), Option.map(show))
		// What a fold hides keeps the focus until the frame is drawn.
		cancelAnimationFrame(MutableRef.get(frame))
		MutableRef.set(
			frame,
			requestAnimationFrame(() => hold(opened()))
		)
	})
	function focusIn(event: FocusEvent) {
		if (event.target instanceof HTMLElement) MutableRef.set(focused, Option.some(event.target))
	}
	function menu(event: MouseEvent) {
		pipe(
			opened(),
			Option.filter(open => event.target instanceof Node && open.contains(event.target)),
			Option.flatMapNullishOr(open => open.querySelector<HTMLElement>('[popovertarget]')),
			Option.map(button => {
				event.preventDefault()
				button.click()
			})
		)
	}
	return Effect.as(
		Effect.acquireUseRelease(
			Effect.sync(() => {
				if (!goBack()) {
					Option.match(MutableRef.get(shown), {onNone: () => scrollerOf(lines).scrollTo({top: 0}), onSome: show})
				}
				if (MutableRef.getAndSet(TURNED, false)) {
					hold(
						Option.firstSomeOf([
							MutableRef.get(looked),
							Option.fromNullishOr(lines.querySelector<HTMLElement>('[data-ride]'))
						])
					)
				}
				changes.observe(page, {childList: true, subtree: true})
				folds.observe(document.documentElement)
				lines.addEventListener('contextmenu', menu)
				page.addEventListener('click', press, true)
				addEventListener('popstate', wentBack)
				page.addEventListener('focusin', focusIn)
				// Whichever of them scrolls in the page's present shape.
				page.addEventListener('scroll', scrolled, {capture: true, passive: true})
			}),
			() => Effect.never,
			() =>
				Effect.sync(() => {
					MutableRef.set(TURNED, true)
					changes.disconnect()
					folds.disconnect()
					cancelAnimationFrame(MutableRef.get(frame))
					lines.removeEventListener('contextmenu', menu)
					page.removeEventListener('click', press, true)
					removeEventListener('popstate', wentBack)
					page.removeEventListener('focusin', focusIn)
					page.removeEventListener('scroll', scrolled, true)
				})
		),
		Component.noop
	)
})

// Every travel day's line, one under another, starting at the ride that stands open. Lines that take turns, told apart by `days`, each return to where they were left.
export function Lines<M>(h: Html.H<M>, options: {readonly days: string}) {
	return h.div.key(options.days).class('ui-lines').onMount(HoldOpenRide({}))
}

// The days after the open ride's, or before it, beside it in as many columns as fit, and on a phone as one page with it.
export function NextDays<M>(
	h: Html.H<M>,
	days: readonly (readonly View.Input<M>[])[],
	options: {readonly before: boolean}
) {
	return h.nav
		.class('ui-lines ui-next-days')
		.attrs({'aria-label': 'Other days', 'data-before': options.before ? '' : undefined})
		.children(...Array.map(days, (lines, at) => h.div.key(`${at}`).children(...lines)))
}

// One day's line, under its date where it is not today's.
export function Line<M>(h: Html.H<M>, options: {readonly changes: number; readonly date: Option.Option<string>}) {
	return h.section
		.class('ui-line')
		.attr('data-changes', options.changes === 1 ? '1' : undefined)
		.children(...Option.toArray(Option.map(options.date, date => h.h2.children(date))))
}

// The line before the first answer.
export function LineBones<M>(h: Html.H<M>) {
	return h.div
		.class('ui-line-bones')
		.attrs({'aria-label': 'Loading', role: 'status'})
		.children(h.i, h.span.children(...Array.makeBy(4, at => h.i.key(`${at}`))))
}

// The lane a ride runs in: one further at every change, over to the third and back again, so any number of changes fits.
function laneOf(leg: number) {
	return [0, 1, 2, 1][leg % 4] ?? 0
}

type TrackOptions = {readonly dashed?: boolean; readonly ink: string}

// A stretch of the line straight down its lane: whole where it is ridden, dashed where it is waited.
function track<M>(h: Html.H<M>, options: TrackOptions) {
	return h
		.el('svg')
		.attrs({
			'aria-hidden': 'true',
			class: 'ui-track',
			'data-dashed': options.dashed === true ? '' : undefined,
			'data-ink': options.ink
		})
		.children(h.el('line').attrs({x1: '50%', x2: '50%', y2: '100%'}))
}

// A station on the line, with its time and the minutes there are to change.
function stopRow<M>(
	h: Html.H<M>,
	stop: RideStop,
	options: {
		readonly above?: View.Input<M>
		readonly below?: View.Input<M>
		readonly change?: RideWords
		readonly lit: boolean
		readonly starts?: boolean
		readonly walks?: boolean
	}
) {
	return h.div
		.class('ui-stop')
		.attrs({
			'data-lit': options.lit ? '' : undefined,
			'data-start': options.starts === true ? '' : undefined,
			'data-walks': options.walks === true ? '' : undefined
		})
		.children(
			h.span.class('ui-way').children(options.above ?? h.i, h.b, options.below ?? h.i),
			h.span
				.class('ui-stop-name')
				.children(
					h.strong.children(stop.name),
					h.span
						.attr('data-tone', Option.isSome(stop.was) ? 'error' : undefined)
						.children(...Option.toArray(Option.map(stop.was, was => h.s.children(was))), stop.time)
				),
			...Option.toArray(
				Option.map(options.change ?? Option.none(), change =>
					h.small.attr('data-tone', Option.getOrUndefined(change.tone)).children(change.text)
				)
			)
		)
}

// The ride before one on its line, and whether that one stands open.
export type RideBefore = Option.Option<{readonly open: boolean; readonly ride: LineRideOptions}>

// The station where the ride before it ends, and the time there is to change.
function changeRow<M>(
	h: Html.H<M>,
	before: RideBefore,
	options: {readonly below: TrackOptions; readonly walks: boolean}
) {
	return Option.getOrUndefined(
		Option.map(before, found =>
			stopRow(h, found.ride.to, {
				above: track(h, {ink: found.open ? 'ink' : 'rest'}),
				below: track(h, options.below),
				change: found.ride.change,
				lit: found.open,
				walks: options.walks
			})
		)
	)
}

// The ride itself down to the next station, or to the end of its line.
function ridden<M>(
	h: Html.H<M>,
	ride: LineRideOptions,
	options: {readonly ink: string; readonly last: boolean; readonly words: readonly View.Input<M>[]}
) {
	return [
		h.div
			.class('ui-ridden')
			.attr('data-last', options.last ? '' : undefined)
			.children(
				h.span.class('ui-way').children(
					track(h, {ink: options.ink}),
					// The slant to the next lane, at its foot: as wide as the lanes are apart.
					!options.last &&
						h
							.el('svg')
							.attrs({'aria-hidden': 'true', class: 'ui-bend', 'data-ink': options.ink, viewBox: '0 0 100 160'})
							.children(
								h.el('path').attrs({d: 'M0 -2V13.4A40 40 0 0 0 11.7 41.7L88.3 118.3A40 40 0 0 1 100 146.6V162'})
							)
				),
				...options.words
			),
		options.last && stopRow(h, ride.to, {above: track(h, {ink: options.ink}), lit: options.ink === 'ink'})
	]
}

// The open ride's part of its day's line: the time left, the station and its time, the number, and where to board and sit.
export function openStretch<M>(
	h: Html.H<M>,
	ride: LineRideOptions,
	options: {
		readonly before: RideBefore
		readonly last: boolean
		// What it offers beyond what it shows.
		readonly menu: View.Input<M>
	}
): readonly View.Input<M>[] {
	const ink = pipe(ride.left, Option.flatMap(Struct.get('tone')), Option.getOrElse(Function.constant('ink')))
	const time = Option.map(ride.left, left =>
		h.strong
			.class('ui-left')
			.style({'--figures': `${String.length(left.text)}`})
			.attr('data-tone', Option.getOrUndefined(left.tone))
			.children(left.text)
	)
	// On the way there the platform is still ahead, so the time left stands before the station; once on board, after it.
	const wait = Option.liftPredicate({dashed: true, ink}, () => !ride.aboard && Option.isSome(time))
	// Once it is reached, the station it leaves says it alone.
	const reached = !ride.elsewhere && Option.exists(options.before, before => before.ride.over)
	const above = Option.orElse(wait, () => Option.as(options.before, reached ? REST : WALK))
	return [
		!reached &&
			changeRow(h, options.before, {
				below: Option.getOrElse(wait, Function.constant(WALK)),
				walks: Option.isNone(wait)
			}),
		Option.getOrUndefined(
			Option.map(wait, dashes =>
				h.div.class('ui-wait').children(h.span.class('ui-way').children(track(h, dashes)), Option.getOrUndefined(time))
			)
		),
		stopRow(h, ride.from, {
			above: Option.getOrUndefined(Option.map(above, way => track(h, way))),
			below: track(h, ride.aboard ? REST : {ink: 'ink'}),
			lit: !ride.aboard,
			starts: true
		}),
		ride.aboard &&
			h.div
				.class('ui-wait')
				.attr('data-aboard', '')
				.children(
					h.span.class('ui-way').children(track(h, REST), h.b.attr('data-ink', ink), track(h, {ink: 'ink'})),
					Option.getOrUndefined(time)
				),
		...ridden(h, ride, {
			ink: 'ink',
			last: options.last,
			words: [
				h.span
					.class('ui-ride-name')
					// Its number takes the width there is, however long.
					.style({'--figures': `${String.length(ride.number)}`})
					.children(h.strong.children(ride.number), options.menu),
				Array.isReadonlyArrayNonEmpty(ride.facts) &&
					h.dl.class('ui-ride-facts').children(
						...Array.map(ride.facts, fact =>
							h.div
								.key(fact.label)
								.attrs({'data-quiet': fact.quiet ? '' : undefined, 'data-tone': Option.getOrUndefined(fact.tone)})
								.children(
									h.dt.children(fact.label),
									h.dd.children(
										fact.value,
										// What its colour says.
										Option.isSome(fact.tone) && h.span.class('ui-hidden').children(' changed'),
										Option.getOrUndefined(Option.map(fact.seenAt, at => h.small.children(`at ${at}`)))
									)
								)
						)
					)
			]
		})
	]
}

// Any other ride's: its number, when it leaves and what needs a look.
export function closedStretch<M>(
	h: Html.H<M>,
	ride: LineRideOptions,
	options: {readonly before: RideBefore; readonly last: boolean}
): readonly View.Input<M>[] {
	// Its own station stands on the line only where it opens the day, and where the ride before it ends at another one.
	const stands = Option.isNone(options.before) || ride.elsewhere
	return [
		changeRow(h, options.before, {below: stands ? WALK : REST, walks: stands}),
		stands &&
			stopRow(h, ride.from, {
				above: Option.getOrUndefined(Option.map(options.before, () => track(h, WALK))),
				below: track(h, REST),
				lit: false
			}),
		...ridden(h, ride, {
			ink: 'rest',
			last: options.last,
			words: [
				h.span.class('ui-ride-name').children(
					h.strong.children(ride.number),
					// Its own station already says when it leaves.
					!stands &&
						h.span.attr('data-tone', Option.isSome(ride.from.was) ? 'error' : undefined).children(ride.from.time)
				),
				Option.getOrUndefined(
					Option.map(ride.note, note => h.small.attr('data-tone', Option.getOrUndefined(note.tone)).children(note.text))
				)
			]
		})
	]
}

export type RidePlaceOptions = {
	readonly id: string
	readonly label: string
	readonly last: boolean
	// Which ride of its day it is.
	readonly leg: number
}

// Where it stands: its lane and the next one's, and whether its bend leads a lane back.
function placed(options: RidePlaceOptions) {
	const lane = laneOf(options.leg)
	const next = laneOf(options.last ? options.leg : Number.increment(options.leg))
	return {
		attrs: {
			'aria-label': options.label,
			'data-back-lane': next < lane ? '' : undefined,
			'data-ride': options.id,
			'data-row-link': ''
		},
		style: {'--lane': `${lane}`, '--next': `${next}`}
	}
}

// The ride that stands open.
export function OpenRide<M>(h: Html.H<M>, options: RidePlaceOptions) {
	const place = placed(options)
	return h.article
		.key(`open:${options.id}`)
		.class('ui-stretch')
		.attrs({...place.attrs, 'aria-current': 'true', tabindex: '-1'})
		.style(place.style)
}

// Any other ride: a press opens it where it stands.
export function ClosedRide<M>(h: Html.H<M>, options: RidePlaceOptions & {readonly href: string}) {
	const place = placed(options)
	return RowLink(h, Option.some(options.href)).key(options.id).class('ui-stretch').attrs(place.attrs).style(place.style)
}

// What the open ride is boarded with: beside its line, and on a phone behind the button under the thumb.
export function RideCodes<M>(
	h: Html.H<M>,
	options: {readonly codes: readonly View.Input<M>[]; readonly number: string}
) {
	return h.div
		.class('ui-codes')
		.attr('data-several', options.codes.length > 1 ? '' : undefined)
		.children(...options.codes, h.p.children(options.number))
}

// A code on its own white, opening over the page for the scanner. Always white, so it scans in the dark as in the light.
export function CodeTile<M>(h: Html.H<M>, options: {readonly label: string; readonly src: Option.Option<string>}) {
	return h.button
		.class('ui-code')
		.attrs({
			'aria-busy': Option.isNone(options.src) ? 'true' : undefined,
			'aria-haspopup': 'dialog',
			'aria-label': options.label,
			disabled: Option.isNone(options.src) ? '' : undefined,
			type: 'button'
		})
		.children(
			Option.match(options.src, {onNone: () => h.i, onSome: src => h.img.attrs({alt: '', draggable: 'false', src})})
		)
}

// The way to the trips travelled, lit while they show, when it leads back.
export function PastButton<M>(h: Html.H<M>, options: {readonly shown: boolean}) {
	return IconButton(h, {
		label: options.shown ? 'Coming trips' : 'Past trips',
		lit: options.shown,
		symbol: 'clock.arrow.circlepath'
	})
}

// The way to the code on a phone, under the thumb.
export function ThumbButton<M>(h: Html.H<M>, options: {readonly disabled: boolean; readonly label: string}) {
	return h.button
		.class('ui-thumb')
		.attrs({'aria-haspopup': 'dialog', disabled: options.disabled ? '' : undefined, type: 'button'})
		.children(h.span.children(options.label))
}

// A ticket or a code over the whole page, closed by its button or Escape.
export function TicketViewer<M>(h: Html.H<M>, label: string, dismiss: Press, options: {readonly code?: boolean} = {}) {
	return dismiss(
		// Its own element each time it opens: without a key it takes the closed question's, still scrolled as it was left.
		h.dialog
			.key('ticket')
			.modal(true)
			.attr('aria-label', label)
			.on('cancel', Function.constUndefined, {preventDefault: 'always'}),
		'cancel'
	)
		.class('ui-ticket-viewer')
		.attr('data-code', options.code === true ? '' : undefined)
		.children(dismiss(IconButton(h, {label: 'Close', symbol: 'xmark'}), 'click'))
}

// One code in it, over whose it is.
export function BoardingCode<M>(h: Html.H<M>, options: {readonly caption: string; readonly src: string}) {
	return h.figure.children(
		h.img.attrs({alt: 'Code', draggable: 'false', src: options.src}),
		h.figcaption.children(options.caption)
	)
}
