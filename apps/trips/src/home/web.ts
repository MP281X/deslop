import {Array, Number, Option, Struct, pipe} from 'effect'

import {Answer} from '@deslop/components/web/answer'
import {Button, MoreMenu} from '@deslop/components/web/controls'
import {Empty} from '@deslop/components/web/feedback'
import {LEAVE, ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Opened, Split} from '@deslop/components/web/split'
import {Mark} from '@deslop/components/web/status'
import {
	ClosedRide,
	CodeTile,
	Line,
	Lines,
	NextDays,
	OpenRide,
	PastButton,
	RideCodes,
	ThumbButton,
	closedStretch,
	openStretch
} from '@deslop/components/web/trip'
import {appIcon} from '@deslop/components/web/wall'

import type {TripsScreen} from '#app.ts'

import {TRIPS_SYMBOL, TRIPS_WORDS, boarding, dayLines, noLines} from './screen.ts'
import type {LineRide, TripLine, nextRides} from './screen.ts'

import {TripsRoute, dayRoute} from '#itinerary/contract.ts'
import {CHECK_DEPARTURE} from '#journey/shared.ts'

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

// One day's line, the open ride large on it.
function dayLine(h: WebHost, screen: TripsScreen, line: TripLine) {
	return Line(h, {changes: Number.decrement(line.rides.length), date: line.date})
		.key(line.id)
		.children(
			...Array.map(line.rides, (ride, leg) => {
				const open = Option.contains(screen.opened, ride.id)
				const last = leg === Number.decrement(line.rides.length)
				const place = {id: ride.id, label: Array.join([...Option.toArray(line.date), ride.label], ', '), last, leg}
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
	// With nothing to board with, the days after the open ride's stand in its place, and under it on a phone.
	const bare = Option.exists(
		opened,
		found =>
			!found.ticket.reading && Array.isReadonlyArrayEmpty(found.ticket.codes) && Option.isNone(found.ticket.opens)
	)
	const days = dayLines(screen.lines)
	const [here, next] = Array.splitAt(
		days,
		pipe(
			days,
			Array.findFirstIndex(Array.some(line => Array.some(line.rides, ride => Option.contains(screen.opened, ride.id)))),
			Option.filter(() => bare),
			Option.match({onNone: () => days.length, onSome: Number.increment})
		)
	)
	return Split(h, {
		key: Option.none(),
		label: 'Trips',
		leave: Option.none(),
		opened: bare
			? Array.isReadonlyArrayNonEmpty(next) &&
				NextDays(
					h,
					Array.map(next, day => Array.map(day, line => dayLine(h, screen, line)))
				).key(next[0][0].id)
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
				Lines(h)
					.key(screen.past.shown ? 'past' : 'ahead')
					.children(...Array.map(Array.flatten(here), line => dayLine(h, screen, line)))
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
export function tripAnswer(h: WebHost, next: ReturnType<typeof nextRides>) {
	return Option.match(next, {
		onNone: () =>
			Answer(h, {
				form: 'rows',
				items: [{key: 'none', lead: Mark(h, appIcon('trips')), title: TRIPS_WORDS.noTrips.title}]
			}),
		onSome: rides =>
			Answer(h, {
				form: 'rows',
				items: Array.map(rides, ride => ({
					end: saidOf(ride.note),
					key: ride.id,
					// What its colours show, in words.
					label: Array.join(
						[
							...Option.toArray(ride.date),
							ride.label,
							// The one note it leaves out.
							...pipe(
								Option.toArray(ride.note),
								Array.map(Struct.get('text')),
								Array.filter(text => text === CHECK_DEPARTURE)
							)
						],
						', '
					),
					// The time there is to change, where that is short.
					line: saidOf(Option.filter(ride.change, change => Option.isSome(change.tone))),
					note: `${Array.join([...Option.toArray(ride.date), Array.join([...Option.toArray(ride.from.was), ride.from.time], ' → ')], ' ')} – ${ride.to.time}`,
					title: ride.number
				}))
			})
	})
}
