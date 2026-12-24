import {Array, Function, Number, Option, Struct, pipe} from 'effect'

import {noneOf} from '@deslop/components/format'
import {AnswerLead, AnswerRows, Told} from '@deslop/components/web/answer'
import {Button, MoreMenu} from '@deslop/components/web/controls'
import {Empty} from '@deslop/components/web/feedback'
import {LEAVE, ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Opened, Split} from '@deslop/components/web/split'
import {
	ClosedRide,
	CodeTile,
	HiddenRide,
	HiddenRides,
	Line,
	Lines,
	OpenRide,
	PastButton,
	RideCodes,
	ThumbButton,
	closedStretch,
	openStretch
} from '@deslop/components/web/trip'

import type {TripsScreen} from '#app.ts'

import {TRIPS_SYMBOL, TRIPS_WORDS, boarding, noLines} from './screen.ts'
import type {LineRide, TripLine, nextRides} from './screen.ts'

import {TripsRoute, dayRoute} from '#itinerary/contract.ts'

function hrefOf(ride: LineRide) {
	return TripsRoute.print(dayRoute(ride.id))
}

// Whose code it is, and where to sit.
function captionOf(ride: LineRide) {
	return Array.join([ride.number, ...Option.toArray(ride.place)], '\n')
}

function labelOf(line: TripLine, ride: LineRide) {
	return Array.join([...Option.toArray(line.date), ride.label], ', ')
}

// What the open ride is boarded with, beside its line: its codes, or the button that opens a ticket with none.
function codesOf(h: WebHost, ride: LineRide, screen: TripsScreen) {
	const ticket = boarding(ride, screen)
	if (ticket.reading) {
		return RideCodes(h, {codes: [CodeTile(h, {label: 'Reading ticket', src: Option.none()})], number: ride.number})
	}
	if (Array.isReadonlyArrayEmpty(ticket.codes) && Option.isNone(ticket.opens)) {
		return Empty(h, {title: noneOf('ticket')})
	}
	const count = ticket.codes.length
	const codes = [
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
	]
	return RideCodes(h, {codes, number: ride.number})
}

// Escape closes a ride its address opened, then the trips travelled.
function leaving(screen: TripsScreen, page: ReturnType<typeof Empty<never>>) {
	if (screen.selection.open) return screen.selection.back(page.attr('data-leaves', ''), LEAVE)
	return screen.past.shown ? screen.past.look(page.attr('data-leaves', ''), LEAVE) : page
}

// The way to the trips travelled, and back.
export function pastButton(h: WebHost, screen: TripsScreen) {
	return screen.past.look(PastButton(h, {shown: screen.past.shown}), 'click')
}

// Every day's line under the last, the open ride's codes beside it or, on a phone, under the thumb.
export function linesPage(h: WebHost, screen: TripsScreen) {
	const others = HiddenRides(h).children(
		...Array.flatMap(screen.others, line =>
			Array.map(line.rides, ride =>
				screen.open(
					HiddenRide(h, {href: hrefOf(ride), id: ride.id, label: labelOf(line, ride), terms: ride.terms}),
					ROW_OPEN,
					() => Option.some(ride.id)
				)
			)
		)
	)
	if (Array.isReadonlyArrayEmpty(screen.lines)) {
		return [leaving(screen, Empty(h, {...noLines(screen.past), symbol: TRIPS_SYMBOL})), others]
	}
	const opened = pipe(
		screen.lines,
		Array.flatMap(Struct.get('rides')),
		Array.findFirst(ride => Option.contains(screen.opened, ride.id))
	)
	const lines = Lines(h)
		.key(screen.past.shown ? 'past' : 'ahead')
		.children(
			...Array.map(screen.lines, line =>
				Line(h, {changes: Number.decrement(line.rides.length), date: line.date})
					.key(line.id)
					.children(
						...Array.map(line.rides, (ride, leg) => {
							const open = Option.contains(screen.opened, ride.id)
							const last = leg === Number.decrement(line.rides.length)
							const place = {id: ride.id, label: labelOf(line, ride), last, leg, terms: ride.terms}
							const before = pipe(
								line.rides,
								Array.get(Number.decrement(leg)),
								Option.map(found => ({open: Option.contains(screen.opened, found.id), ride: found}))
							)
							if (!open) {
								return screen
									.open(ClosedRide(h, {...place, href: hrefOf(ride)}), ROW_OPEN, () => Option.some(ride.id))
									.children(...closedStretch(h, ride, {before, last}))
							}
							// What it offers beyond what it shows, under its booking code: its ticket first, its delete last.
							const menu = MoreMenu(h, {choose: screen.act, items: screen.actions, note: ride.booking})
							return OpenRide(h, place).children(...openStretch(h, ride, {before, last, menu}))
						})
					)
			)
		)
	return Split(h, {
		key: Option.none(),
		label: 'Trips',
		leave: Option.none(),
		opened: pipe(
			opened,
			Option.map(ride =>
				Opened(h, {chosen: false, href: hrefOf(ride), label: ride.number, within: false}).children(
					codesOf(h, ride, screen)
				)
			),
			Option.getOrUndefined
		),
		rows: [
			leaving(screen, lines),
			// The same under the thumb on a phone, whose page the line fills.
			Option.getOrUndefined(
				Option.flatMap(opened, ride => {
					const ticket = boarding(ride, screen)
					return Option.firstSomeOf([
						Option.map(ticket.opens, opens =>
							screen.act(ThumbButton(h, {disabled: false, label: 'Ticket'}), 'click', () => Option.some(opens.id))
						),
						Option.map(Array.head(ticket.codes), src =>
							screen.preview.zoom(ThumbButton(h, {disabled: false, label: 'Code'}), 'click', {
								src,
								text: captionOf(ride)
							})
						),
						Option.liftPredicate(ThumbButton(h, {disabled: true, label: 'Code'}), () => ticket.reading)
					])
				})
			),
			others
		]
	})
}

// The answer to "when is my train" in a chat: the ride the page opens, then every ride of its day in two lines.
export function tripAnswer(h: WebHost, next: ReturnType<typeof nextRides>) {
	return Option.match(next, {
		onNone: () => [Empty(h, {symbol: TRIPS_SYMBOL, title: TRIPS_WORDS.noTrips.title})],
		onSome: found => {
			const ride = found.ride
			const onwards = Array.dropWhile(found.rides, each => each.id !== ride.id)
			const lost = Array.some(
				onwards,
				each =>
					Option.isSome(each.failed) || Option.exists(each.change, change => Option.contains(change.tone, 'error'))
			)
			// Where the day ends, unless a ride on the way there will not run or is not caught.
			const end = pipe(
				Array.last(onwards),
				Option.filter(last => last.id !== ride.id && !lost),
				Option.map(last => `, then ${last.to.name}`),
				Option.getOrElse(Function.constant(''))
			)
			// The time beside the time left is the one it counts to.
			const way = ride.aboard
				? `to ${ride.to.name}, ${ride.to.time}`
				: `from ${Array.join([ride.from.name, ...Option.toArray(ride.date), ride.from.time], ', ')}, to ${ride.to.name}`
			return [
				AnswerLead(h, {
					note: {text: `${ride.number} ${way}${end}`, tone: Option.none()},
					value: {text: found.left.spoken, tone: found.left.tone}
				}),
				// Its number and times, then where to stand and sit, and at the end that it will not run or the time there is to change.
				AnswerRows(
					h,
					Array.map(found.rides, each => {
						const said = pipe(
							each.failed,
							Option.map(text => ({text, tone: Option.some('error' as const)})),
							Option.orElse(() => each.change)
						)
						return {
							end: Option.getOrUndefined(Option.map(said, Struct.get('text'))),
							endTone: Option.getOrUndefined(Option.flatMap(said, Struct.get('tone'))),
							key: each.id,
							label: each.label,
							line: pipe(
								each.stand,
								Array.appendAll(Array.fromOption(Option.map(each.place, text => ({text, tone: Option.none()})))),
								Array.map(part => Told(h, part)),
								Array.intersperse(', ')
							),
							note: `${Array.join([...Option.toArray(each.from.was), each.from.time], ' → ')} – ${each.to.time}`,
							title: each.number
						}
					})
				)
			]
		}
	})
}
