import './layout.css'

import {Array, Effect, Equal, Function, MutableRef, Number, Option, String, Struct, pipe} from 'effect'

import {Component, Mount} from 'effect/ui'
import type {View} from 'effect/ui'

import {Answer} from '@deslop/components/web/answer'
import {Button, IconButton, MoreMenu, Skeleton} from '@deslop/components/web/controls'
import {Empty} from '@deslop/components/web/feedback'
import {scrollerOf} from '@deslop/components/web/layout'
import {
	CodeTile,
	Connector,
	Hidden,
	Marker,
	PlatformTrain,
	ShareLine,
	SignMark,
	ThumbButton
} from '@deslop/components/web/media'
import {LEAVE, ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Opened, Split} from '@deslop/components/web/split'
import {Mark} from '@deslop/components/web/status'
import {Heading, textStyle} from '@deslop/components/web/type'
import {appIcon} from '@deslop/components/web/wall'

import type {TripsScreen} from '#app.ts'

import {TRIPS_SYMBOL, boarding, dayLines, noLines} from './screen.ts'
import type {LineRide, TripLine, nextRides} from './screen.ts'

import {TripsRoute, dayRoute, home} from '#itinerary/contract.ts'
import {TRAIN_MARKS} from '#marks/shared.ts'

// The part of the line that is not the open ride's.
const REST = {ink: 'rest'}
// The way from one station to another, walked.
const WALK = {dashed: true, ink: 'rest'}
// How much of a ride may show and still not be the one looked at.
const RIM = 44

// Whether this page stands where another day's lines just stood, as the trips travelled do for the ones to come.
const TURNED = MutableRef.make(false)
// Where someone reads: the rides looked at, one a side, how far down each stands and its side is scrolled, and how wide the window is.
type Place = {
	readonly looked: readonly {readonly id: string; readonly top: number}[]
	readonly tops: readonly number[]
	readonly width: number
}
// Where each address was left, to go back to, and the ride open there.
type Left = {readonly address: string; readonly open: string; readonly place: Place}
const LEFT = MutableRef.make(Array.empty<Left>())
// Back across a dozen recent selections, not every board revision since launch.
const HISTORY = 12

type TrackOptions = {readonly dashed?: boolean; readonly ink: string}
function track<M>(h: WebHost<M>, options: TrackOptions) {
	return Connector(h, options).attr('class', 'app-track')
}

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

function inSight(ride: HTMLElement, box: DOMRect) {
	const place = ride.getBoundingClientRect()
	return place.bottom > box.top + RIM && place.top < box.bottom - RIM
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
	// How wide the window is.
	const width = MutableRef.make(innerWidth)
	// How the page stands, and where whoever reads it last put it: a fold keeps to that, so folding back finds it.
	const stands = MutableRef.make<Place>({looked: [], tops: [], width: innerWidth})
	const reads = MutableRef.make(MutableRef.get(stands))
	// Which page this was: a ride that opens at the same address opens by itself.
	const address = MutableRef.make(location.pathname)
	const focused = MutableRef.make(Option.none<HTMLElement>())
	const frame = MutableRef.make(0)
	// Whether the browser went back or forward, which returns to where the page stood, with nothing pressed since.
	const returned = MutableRef.make(false)
	function sides() {
		return [scrollerOf(lines), ...page.querySelectorAll('nav')]
	}
	function topsOf() {
		return Array.map(sides(), Struct.get('scrollTop'))
	}
	// Once a ride read is gone, what stands there now.
	function readAt() {
		const place = MutableRef.get(reads)
		return Array.every(place.looked, side => Option.isSome(rideOf(side.id))) ? place : MutableRef.get(stands)
	}
	function keep() {
		const entry = {
			// As drawn: the address changes before the page does.
			address: MutableRef.get(address),
			open: idOf(opened()),
			place: readAt()
		}
		MutableRef.update(LEFT, left =>
			pipe(
				left,
				Array.filter(item => item.address !== entry.address),
				Array.prepend(entry),
				Array.take(HISTORY)
			)
		)
	}
	// The router may draw the new day before our popstate listener runs.
	function leave(event: NavigateEvent) {
		MutableRef.set(returned, event.navigationType === 'traverse')
	}
	function look() {
		const box = scrollerOf(lines).getBoundingClientRect()
		// Looking up every off-screen row would force layout of the whole board on a dialog close.
		MutableRef.set(stands, {
			looked: pipe(
				Array.getSomes([
					pipe(
						opened(),
						Option.filter(ride => inSight(ride, box)),
						Option.orElse(() =>
							Array.findFirst(lines.querySelectorAll<HTMLElement>('[data-ride]'), ride => inSight(ride, box))
						)
					),
					pipe(
						Option.fromNullishOr(page.querySelector<HTMLElement>('[data-next-days]')),
						Option.filter(side =>
							Option.exists(
								Option.fromNullishOr(side.querySelector<HTMLElement>('[data-ride]')),
								ride => scrollerOf(ride).scrollTop > 0
							)
						),
						Option.flatMap(side =>
							Array.findFirst(side.querySelectorAll<HTMLElement>('[data-ride]'), ride => inSight(ride, box))
						)
					)
				]),
				Array.dedupeWith((one, other) => scrollerOf(one) === scrollerOf(other)),
				Array.map(ride => ({id: idOf(Option.some(ride)), top: topOf(ride)}))
			),
			tops: topsOf(),
			width: innerWidth
		})
	}
	// Whoever reads is where the page stands.
	function settle() {
		look()
		MutableRef.set(reads, MutableRef.get(stands))
	}
	// The first of its day under the day's date.
	function show(ride: HTMLElement) {
		const start = ride.matches('h2 + *') ? ride.parentElement : ride
		start?.scrollIntoView({behavior: 'instant', block: 'start'})
		look()
	}
	function turn(ride: HTMLElement) {
		show(ride)
		settle()
	}
	// Leaves the rides where they were looked at.
	function stay(rides: Place['looked']) {
		Array.forEach(rides, side => {
			Option.map(rideOf(side.id), ride => scrollerOf(ride).scrollBy({behavior: 'instant', top: topOf(ride) - side.top}))
		})
	}
	// Puts the rides looked at where they stood then, whatever came or went since, and in a window of another width at the top.
	function restore(place: Place) {
		if (place.width === innerWidth) {
			Array.forEach(sides(), (side, at) => side.scrollTo({top: place.tops[at] ?? 0}))
			stay(place.looked)
		} else {
			// The one looked at may stand beside the open one, on the side that scrolls by itself.
			Option.map(opened(), show)
			Array.forEach(place.looked, side => {
				Option.map(rideOf(side.id), show)
			})
		}
		look()
		MutableRef.set(reads, place)
	}
	function goBack() {
		const left = pipe(
			MutableRef.get(LEFT),
			Array.findFirst(item => item.address === location.pathname),
			// The ride open then, where another one is now, is no place.
			Option.filter(
				item => item.open === idOf(opened()) || !Array.some(item.place.looked, side => side.id === item.open)
			)
		)
		Option.map(left, entry => {
			restore(entry.place)
		})
		return Option.isSome(left)
	}
	function scrolled() {
		// A fold, or what the page did by itself, is nobody's scroll.
		if (MutableRef.get(width) !== innerWidth || Equal.equals(MutableRef.get(stands).tops, topsOf())) return
		settle()
		keep()
	}
	const changes = new MutationObserver(() => {
		const found = opened()
		const before = MutableRef.getAndSet(shown, found)
		const isHere = MutableRef.getAndSet(address, location.pathname) === location.pathname
		const kept = Array.filter(MutableRef.get(stands).looked, side => isHere && Option.isSome(rideOf(side.id)))
		// Rows that go or come above what is looked at leave it where it stood.
		stay(kept)
		look()
		// The same ride may be drawn anew as others of its day come and go, and the list stays where it is read.
		const same = idOf(before) === idOf(found)
		// Such as a deleted ride's row.
		const lost = Option.exists(MutableRef.get(focused), ride => !ride.isConnected)
		if (same && !lost) return
		// Gone back to, the page stands as it was left, and the keyboard on the ride that closed.
		const closed = rideOf(idOf(before))
		const isLeft = !same && MutableRef.getAndSet(returned, false) && goBack()
		if (!same && !isLeft) {
			// Whoever reads another one is left there when the next ride opens by itself.
			if (!Option.exists(Array.head(kept), side => side.id !== idOf(before))) Option.map(found, turn)
			// Back restores the link we left. Don't focus the ride that opens by default before it can.
			if (!isHere && location.pathname === TripsRoute.print(home)) return
		}
		hold(
			Option.firstSomeOf([
				Option.filter(closed, ride => isLeft && inSight(ride, scrollerOf(ride).getBoundingClientRect())),
				found,
				closed,
				Option.fromNullishOr(lines.querySelector<HTMLElement>('[data-ride]'))
			])
		)
	})
	const folds = new ResizeObserver(() => {
		if (MutableRef.getAndSet(width, innerWidth) === innerWidth) return
		restore(readAt())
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
					Option.match(MutableRef.get(shown), {onNone: () => scrollerOf(lines).scrollTo({top: 0}), onSome: turn})
				}
				if (MutableRef.getAndSet(TURNED, false)) {
					hold(
						Option.firstSomeOf([
							pipe(
								MutableRef.get(stands).looked,
								Array.head,
								Option.flatMap(side => rideOf(side.id))
							),
							Option.fromNullishOr(lines.querySelector<HTMLElement>('[data-ride]'))
						])
					)
				}
				changes.observe(lines.closest('nav')?.parentElement ?? page, {childList: true, subtree: true})
				folds.observe(document.documentElement)
				lines.addEventListener('contextmenu', menu)
				page.addEventListener('click', keep, true)
				window.navigation.addEventListener('navigate', leave)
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
					page.removeEventListener('click', keep, true)
					window.navigation.removeEventListener('navigate', leave)
					page.removeEventListener('focusin', focusIn)
					page.removeEventListener('scroll', scrolled, true)
				})
		),
		Component.noop
	)
})

// The days after the open ride's, or before it, beside it in as many columns as fit, and on a phone as one page with it.
function NextDays<M>(h: WebHost<M>, days: readonly (readonly View.Input<M>[])[], options: {readonly before: boolean}) {
	return h.nav
		.class('app-lines app-next-days')
		.attr('data-next-days', '')
		.attr('data-numeric', '')
		.attrs({'aria-label': 'Other days', 'data-before': options.before ? '' : undefined})
		.children(...Array.map(days, (lines, at) => h.div.key(`${at}`).children(...lines)))
}

// The line before the first answer, on the side where it will stand: the date, the time left, the station, the number and where to sit.
export function LineBones<M>(h: WebHost<M>) {
	return Split(h, {
		key: Option.none(),
		label: 'Trips',
		leave: Option.none(),
		opened: undefined,
		rows: [
			Skeleton(h)
				.class('app-line-bones')
				.children(
					h.i.key('date'),
					h.i.key('line'),
					h.span.key('words').children(...Array.makeBy(4, at => h.i.key(`${at}`)))
				)
		]
	})
}

// A station on the line, with its time and the minutes there are to change.
function stopRow<M>(
	h: WebHost<M>,
	stop: LineRide['from'],
	options: {
		readonly above?: View.Input<M>
		readonly below?: View.Input<M>
		readonly change?: LineRide['change']
		readonly lit: boolean
	}
) {
	return h.div
		.class('app-stop')
		.attr('data-emphasis', options.lit ? 'normal' : 'quiet')
		.children(
			h.span
				.class('app-way')
				.children(options.above ?? h.i, Marker(h, options.lit ? 'ring' : 'muted'), options.below ?? h.i),
			h.span
				.class('app-stop-name')
				.attrs(textStyle(options.lit ? 'title' : 'compact'))
				.children(
					h.strong.children(stop.name),
					h.span
						.attr('data-tone', Option.isSome(stop.was) ? 'error' : undefined)
						.children(
							...Option.toArray(Option.map(stop.was, was => h.s.attrs(textStyle('secondary')).children(was))),
							stop.time
						)
				),
			...Option.toArray(
				Option.map(options.change ?? Option.none(), change =>
					h.small
						.attrs(textStyle('secondary'))
						.attr('data-tone', Option.getOrUndefined(change.tone))
						.children(change.text)
				)
			)
		)
}

// The ride before one on its line, and whether that one stands open.
type RideBefore = Option.Option<{readonly open: boolean; readonly ride: LineRide}>

// Whether the open ride under way already said this change, its platforms and its time.
function told(before: RideBefore) {
	return Option.exists(before, found => found.open && found.ride.aboard)
}

// The station where the ride before it ends, and the time there is to change, waited and not ridden.
function changeRow<M>(h: WebHost<M>, before: RideBefore) {
	return Option.getOrUndefined(
		Option.map(before, found =>
			stopRow(h, found.ride.to, {
				above: track(h, found.open ? {ink: 'ink'} : REST),
				below: track(h, WALK),
				change: found.ride.change,
				lit: found.open
			})
		)
	)
}

// The sign its train carries and its number, or its name where it has none.
function rideName<M>(h: WebHost<M>, ride: LineRide) {
	return Option.match(ride.mark, {
		onNone: () => h.strong.children(ride.number),
		onSome: mark => h.strong.children(SignMark(h, {label: mark.sign, ...TRAIN_MARKS[mark.sign]}), ` ${mark.number}`)
	})
}

// The ride itself down to the next station, or to the end of its line.
function ridden<M>(
	h: WebHost<M>,
	ride: LineRide,
	options: {readonly last: boolean; readonly lit: boolean; readonly words: readonly View.Input<M>[]}
) {
	const ink = options.lit ? 'ink' : 'rest'
	return [
		h.div
			.class('app-ridden')
			.attr('data-emphasis', options.lit ? 'normal' : 'quiet')
			.children(h.span.class('app-way').children(track(h, {ink})), ...options.words),
		options.last && stopRow(h, ride.to, {above: track(h, {ink}), lit: options.lit})
	]
}

// When it boards, and where to sit.
function rideFacts<M>(h: WebHost<M>, ride: LineRide) {
	return (
		Array.isReadonlyArrayNonEmpty(ride.facts) &&
		h.dl
			.class('app-ride-facts')
			.children(
				...Array.map(ride.facts, fact =>
					h.div
						.key(fact.label)
						.children(
							h.dt.attrs(textStyle('secondary')).children(fact.label),
							h.dd.attrs(textStyle('highlight')).children(fact.value)
						)
				)
			)
	)
}

type Step = Option.Option.Value<LineRide['step']>
type Side = Option.Option.Value<Step['from']>

// One platform of a change and its time, the time towards the middle.
function sideOf<M>(h: WebHost<M>, side: Side, options: {readonly leaves: boolean}) {
	const time = h.span
		.class('app-side-time')
		.attrs(textStyle('title'))
		.attr('data-tone', Option.isSome(side.was) ? 'error' : undefined)
		.children(
			...Option.toArray(Option.map(side.was, was => h.s.attrs(textStyle('secondary')).children(was))),
			side.time
		)
	const post = Option.getOrUndefined(
		Option.map(side.post, found =>
			h.span
				.class('app-side-post')
				.attrs({
					...textStyle('display'),
					'data-emphasis': found.quiet ? 'quiet' : undefined,
					'data-tone': Option.getOrUndefined(found.tone)
				})
				.style({'--layout-figures': `${Number.max(3, String.length(found.value))}`})
				.children(
					Hidden(h).children(`${found.label} `),
					h.strong.children(found.value),
					// What its colour says.
					Option.isSome(found.tone) && Hidden(h).children(' changed'),
					Option.getOrUndefined(
						Option.map(found.seenAt, at => h.small.attrs(textStyle('secondary')).children(`at ${at}`))
					)
				)
		)
	)
	return h.span
		.class('app-side')
		.attr('data-leaves', options.leaves ? '' : undefined)
		.children(...(options.leaves ? [time, post] : [post, time]))
}

// What stands at a platform: a train in the colour its operator signs with, where it has one, and a plane or a bus as its symbol.
function standing<M>(h: WebHost<M>, ride: Option.Option<LineRide>, options: {readonly mirrored: boolean}) {
	return PlatformTrain(h, {
		...options,
		ink: pipe(
			ride,
			Option.flatMap(Struct.get('mark')),
			Option.flatMap(mark => TRAIN_MARKS[mark.sign].tint),
			Option.map(Struct.get('fill'))
		),
		symbol: pipe(
			ride,
			Option.map(Struct.get('symbol')),
			Option.filter(symbol => symbol !== 'tram.fill')
		)
	})
}

// The two platforms that are known and the way between them, never a map of the station.
function wayOf<M>(
	h: WebHost<M>,
	step: Step,
	trains: {readonly from: Option.Option<LineRide>; readonly to: Option.Option<LineRide>}
) {
	const posted = Option.exists(step.to, side => Option.isSome(side.post))
	if (Option.isNone(step.from) && !posted) return
	const ink = pipe(step.wait, Option.flatMap(Struct.get('tone')), Option.getOrElse(Function.constant('rest')))
	return h.div
		.class('app-platforms')
		.attr('aria-hidden', 'true')
		.children(
			Option.isSome(step.from) && standing(h, trains.from, {mirrored: true}),
			Option.isSome(step.to) &&
				h.span.class('app-walk').children(
					Marker(h, 'ring').attr('data-ink', ink),
					Connector(h, {
						dashed: true,
						ink,
						path: {
							// Under the tracks from one platform to the other, and straight to the first.
							d: Option.isSome(step.from) ? 'M0 20H18V80H82V20H100' : 'M0 20H100',
							viewBox: '0 0 100 100'
						}
					}).attr('preserveAspectRatio', 'none'),
					Connector(h, {ink, path: {d: 'M2 2L10 10L2 18', viewBox: '0 0 12 20'}}).attr('class', 'app-walk-end')
				),
			Option.isSome(step.to) && standing(h, trains.to, {mirrored: false})
		)
}

// What comes next, first on the page: the ride under way as a thin line, then where the change is, how long there is for it, and from which platform to which.
function stepBlock<M>(
	h: WebHost<M>,
	ride: LineRide,
	step: Step,
	options: {readonly before: RideBefore; readonly menu: View.Input<M>; readonly next: Option.Option<LineRide>}
) {
	const trains = ride.aboard
		? {from: Option.some(ride), to: options.next}
		: {from: Option.map(options.before, Struct.get('ride')), to: Option.some(ride)}
	return h.div.class('app-step').children(
		Option.getOrUndefined(
			Option.map(ride.ridden, share =>
				h.div
					.class('app-aboard')
					.attrs(textStyle('compact'))
					.children(
						rideName(h, ride),
						// Once nothing follows, the time left to arrive is what stands large.
						Option.isSome(step.to) &&
							Option.getOrUndefined(
								Option.map(ride.left, left =>
									h.span.attr('data-tone', Option.getOrUndefined(left.tone)).children(left.text)
								)
							),
						ShareLine(h, share),
						...Option.toArray(Option.map(ride.place, place => h.small.attrs(textStyle('secondary')).children(place)))
					)
			)
		),
		h.div.class('app-place').attrs(textStyle('large')).children(h.strong.children(step.place), options.menu),
		Option.getOrUndefined(
			Option.map(step.wait, wait =>
				h.strong
					.class('app-left')
					.attrs(textStyle('counter'))
					.style({'--layout-figures': `${String.length(wait.text)}`})
					.attr('data-tone', Option.getOrUndefined(wait.tone))
					.children(wait.text)
			)
		),
		h.div
			.class('app-sides')
			.children(
				Option.getOrUndefined(Option.map(step.from, side => sideOf(h, side, {leaves: false}))),
				Option.getOrUndefined(Option.map(step.to, side => sideOf(h, side, {leaves: true})))
			),
		wayOf(h, step, trains)
	)
}

// The open ride's part of its day's line: what comes next, then the ride itself unless it is the one under way.
function openStretch<M>(
	h: WebHost<M>,
	ride: LineRide,
	options: {
		readonly before: RideBefore
		readonly last: boolean
		// What it offers beyond what it shows.
		readonly menu: View.Input<M>
		readonly next: Option.Option<LineRide>
	}
) {
	// Once it is reached, the station it leaves says it alone.
	const arrives =
		(ride.elsewhere || !Option.exists(options.before, before => before.ride.over)) &&
		!told(options.before) &&
		changeRow(h, options.before)
	return Option.match(ride.step, {
		onNone: () => [
			arrives,
			stopRow(h, ride.from, {
				above: Option.getOrUndefined(Option.map(options.before, () => track(h, WALK))),
				below: track(h, {ink: 'ink'}),
				lit: true
			}),
			...ridden(h, ride, {
				last: options.last,
				lit: true,
				words: [
					h.span.class('app-ride-name').attrs(textStyle('title')).children(rideName(h, ride), options.menu),
					Option.getOrUndefined(
						Option.map(ride.left, left =>
							h.small.attrs(textStyle('row')).attr('data-tone', Option.getOrUndefined(left.tone)).children(left.text)
						)
					),
					rideFacts(h, ride)
				]
			})
		],
		onSome: step => [
			arrives,
			stepBlock(h, ride, step, options),
			...(ride.aboard
				? []
				: ridden(h, ride, {
						last: options.last,
						lit: true,
						words: [
							h.span.class('app-ride-name').attrs(textStyle('title')).children(rideName(h, ride)),
							rideFacts(h, ride)
						]
					}))
		]
	})
}

// Any other ride's: its number, when it leaves and what needs a look.
function closedStretch<M>(
	h: WebHost<M>,
	ride: LineRide,
	options: {readonly before: RideBefore; readonly last: boolean}
) {
	// The open ride on its way here said where it leaves from, and when.
	const said = told(options.before)
	// Its own station stands on the line only where it opens the day, and where the ride before it ends at another one.
	const stands = !said && (Option.isNone(options.before) || ride.elsewhere)
	return [
		!said && changeRow(h, options.before),
		stands &&
			stopRow(h, ride.from, {
				above: Option.getOrUndefined(Option.map(options.before, () => track(h, WALK))),
				below: track(h, REST),
				lit: false
			}),
		...ridden(h, ride, {
			last: options.last,
			lit: false,
			words: [
				h.span
					.class('app-ride-name')
					.attrs(textStyle('compact'))
					.children(
						rideName(h, ride),
						!stands &&
							!said &&
							h.span.attr('data-tone', Option.isSome(ride.from.was) ? 'error' : undefined).children(ride.from.time)
					),
				!said &&
					Option.getOrUndefined(
						Option.map(ride.note, note =>
							h.small.attrs(textStyle('row')).attr('data-tone', Option.getOrUndefined(note.tone)).children(note.text)
						)
					)
			]
		})
	]
}

// What the open ride is boarded with: beside its line, and on a phone behind the button under the thumb.
function RideCodes<M>(h: WebHost<M>, options: {readonly codes: readonly View.Input<M>[]; readonly number: string}) {
	return h.div
		.class('app-codes')
		.attr('data-several', options.codes.length > 1 ? '' : undefined)
		.children(...options.codes, h.p.attrs(textStyle('label')).children(options.number))
}

function hrefOf(ride: LineRide) {
	return TripsRoute.print(dayRoute(ride.id))
}

// Whose code it is, and where to sit.
function captionOf(ride: LineRide) {
	return Array.join([ride.number, ...Option.toArray(ride.place)], '\n')
}

// What the open ride is boarded with, beside its line: its codes, or the button that opens a ticket with none.
function codesOf(h: WebHost, ride: LineRide, screen: TripsScreen, ticket: ReturnType<typeof boarding>) {
	if (ticket.reading) {
		return RideCodes(h, {codes: [CodeTile(h, {label: 'Reading ticket', src: Option.none()})], number: ride.number})
	}
	const count = ticket.codes.length
	return RideCodes(h, {
		codes: [
			...Array.map(ticket.codes, (src, index) =>
				screen.preview
					.zoom(
						CodeTile(h, {
							label: count === 1 ? 'Code' : `Code ${Number.increment(index)} of ${count}`,
							src: Option.some(src)
						}),
						'click',
						{src, text: captionOf(ride)}
					)
					.key(src)
			),
			...Option.toArray(
				Option.map(ticket.opens, opens =>
					screen.act(Button(h), 'click', () => Option.some(opens.id)).children(opens.label)
				)
			)
		],
		number: ride.number
	})
}

// Escape closes a ride its address opened, then the trips travelled.
function leaving(screen: TripsScreen, page: ReturnType<typeof Empty<never>>) {
	if (screen.selection.open) return screen.selection.back(page.attr('data-leaves', ''), LEAVE)
	return screen.past.shown ? screen.past.look(page.attr('data-leaves', ''), LEAVE) : page
}

// The way to the trips travelled, and back.
export function pastButton(h: WebHost, screen: TripsScreen) {
	return screen.past.look(
		IconButton(h, {
			label: screen.past.shown ? 'Coming trips' : 'Past trips',
			lit: screen.past.shown,
			symbol: 'clock.arrow.circlepath'
		}),
		'click'
	)
}

// One day's line, the open ride large on it.
function dayLine(h: WebHost, screen: TripsScreen, line: TripLine) {
	return h.section
		.class('app-line')
		.key(line.id)
		.children(
			...Option.toArray(Option.map(line.date, date => Heading(h, 'section').children(date))),
			...Array.map(line.rides, (ride, leg) => {
				const open = Option.contains(screen.opened, ride.id)
				const last = leg === Number.decrement(line.rides.length)
				const attrs = {
					'aria-label': Array.join([...Option.toArray(line.date), ride.label], ', '),
					'data-ride': ride.id,
					'data-row-link': ''
				}
				const before = pipe(
					line.rides,
					Array.get(Number.decrement(leg)),
					Option.map(found => ({open: Option.contains(screen.opened, found.id), ride: found}))
				)
				if (!open) {
					return screen
						.open(
							RowLink(h, Option.some(hrefOf(ride)))
								.class('app-stretch')
								.attr('data-interactive-row', '')
								.key(ride.id)
								.attrs(attrs),
							ROW_OPEN,
							() => Option.some(ride.id)
						)
						.children(...closedStretch(h, ride, {before, last}))
				}
				// What it offers beyond what it shows, under its booking code: its ticket first, its delete last.
				const menu = MoreMenu(h, {choose: screen.act, items: screen.actions, note: ride.booking})
				return h.article
					.class('app-stretch')
					.attr('data-focus', 'silent')
					.key(`open:${ride.id}`)
					.attrs({...attrs, 'aria-current': 'true', tabindex: '-1'})
					.children(...openStretch(h, ride, {before, last, menu, next: Array.get(line.rides, Number.increment(leg))}))
			})
		)
}

// Every day's line under the last, the open ride's codes beside it or, on a phone, under the thumb.
export function linesPage(h: WebHost, screen: TripsScreen) {
	if (Array.isReadonlyArrayEmpty(screen.lines)) {
		return leaving(screen, Empty(h, {...noLines(screen.past), symbol: TRIPS_SYMBOL}))
	}
	const opened = pipe(
		screen.lines,
		Array.flatMap(Struct.get('rides')),
		Array.findFirst(ride => Option.contains(screen.opened, ride.id)),
		Option.map(ride => ({ride, ticket: boarding(ride, screen)}))
	)
	// With nothing to board with, the days after the open ride's stand in its place, and under it on a phone; after the last, the ones before it.
	const bare = !Option.exists(
		opened,
		found =>
			found.ticket.reading || Array.isReadonlyArrayNonEmpty(found.ticket.codes) || Option.isSome(found.ticket.opens)
	)
	const days = dayLines(screen.lines)
	const at = pipe(
		days,
		Array.findFirstIndex(Array.some(line => Array.some(line.rides, ride => Option.contains(screen.opened, ride.id)))),
		Option.getOrElse(Function.constant(0))
	)
	const last = at === Number.decrement(days.length)
	const [before, after] = Array.splitAt(days, last ? at : Number.increment(at))
	const [here, others] = last ? [after, before] : [before, after]
	return Split(h, {
		key: Option.none(),
		label: 'Trips',
		leave: Option.none(),
		opened: bare
			? Array.match(others, {
					onEmpty: Function.constUndefined,
					onNonEmpty: remaining =>
						NextDays(
							h,
							Array.map(remaining, day => Array.map(day, line => dayLine(h, screen, line))),
							{before: last}
						).key(remaining[0][0].id)
				})
			: Option.getOrUndefined(
					Option.map(opened, found =>
						Opened(h, {chosen: false, href: hrefOf(found.ride), id: found.ride.id, label: found.ride.number}).children(
							codesOf(h, found.ride, screen, found.ticket)
						)
					)
				),
		rows: [
			leaving(
				screen,
				h.div
					.class('app-lines')
					.attr('data-numeric', '')
					.key(screen.past.shown ? 'past' : 'ahead')
					.onMount(HoldOpenRide({}))
					.children(...Array.map(Array.flatten(bare ? here : days), line => dayLine(h, screen, line)))
			),
			// The same under the thumb on a phone, whose page the line fills.
			Option.getOrUndefined(
				Option.flatMap(opened, found =>
					Option.firstSomeOf([
						Option.map(found.ticket.opens, opens =>
							screen.act(ThumbButton(h, {disabled: false, label: 'Ticket'}), 'click', () => Option.some(opens.id))
						),
						Option.map(Array.head(found.ticket.codes), src =>
							screen.preview.zoom(ThumbButton(h, {disabled: false, label: 'Code'}), 'click', {
								src,
								text: captionOf(found.ride)
							})
						),
						Option.liftPredicate(ThumbButton(h, {disabled: true, label: 'Code'}), () => found.ticket.reading)
					])
				)
			)
		]
	})
}

function saidOf(said: LineRide['note']) {
	return Option.getOrUndefined(Option.map(said, found => ({text: found.text, tone: Option.getOrUndefined(found.tone)})))
}

// The answer to "when is my train" in a chat: every ride of its day, its times and where to board it, and in colour what changed or will not run.
export function tripAnswer(h: WebHost, next: ReturnType<typeof nextRides>, options: {readonly anyPast?: boolean} = {}) {
	return Option.match(next, {
		onNone: () =>
			Answer(h, {
				form: 'rows',
				items: [
					{
						key: 'none',
						lead: Mark(h, appIcon('trips')),
						title: noLines({any: options.anyPast === true, shown: false}).title
					}
				]
			}),
		onSome: rides =>
			Answer(h, {
				form: 'rows',
				items: Array.map(rides, ride => ({
					end: saidOf(ride.note),
					key: ride.id,
					label: Array.join([...Option.toArray(ride.date), ride.label], ', '),
					// The wait onto the next ride, length and next platform first.
					line: saidOf(ride.changeCard),
					note: `${Array.join([...Option.toArray(ride.date), Array.join([...Option.toArray(ride.from.was), ride.from.time], ' → ')], ' ')} – ${ride.to.time}`,
					title: ride.number
				}))
			})
	})
}
