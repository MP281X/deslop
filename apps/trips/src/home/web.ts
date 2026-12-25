import {Array, Function, Number, Option, Struct, pipe} from 'effect'

import {AnswerCard, AnswerRows, Told} from '@deslop/components/web/answer'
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

// The answer to "when is my train" in a chat: one grey line with the time left, what is wrong with the day, the time, the platform and where it goes; a tap opens every ride of its day in two lines.
export function tripAnswer(h: WebHost, next: ReturnType<typeof nextRides>) {
	return Option.match(next, {
		onNone: () => AnswerCard(h, {headline: TRIPS_WORDS.noTrips.title, marks: [Mark(h, appIcon('trips'))]}),
		onSome: found => {
			const ride = found.ride
			const onwards = Array.dropWhile(found.rides, each => each.id !== ride.id)
			// Where the day ends, unless a ride on the way there will not run or is not caught.
			const then = pipe(
				Array.last(onwards),
				Option.filter(last => last.id !== ride.id),
				Option.filter(() =>
					Array.every(
						onwards,
						each =>
							Option.isNone(each.failed) && !Option.exists(each.change, change => Option.contains(change.tone, 'error'))
					)
				),
				Option.match({onNone: Function.constant(''), onSome: last => `, then ${last.to.name}`})
			)
			const [route, time, was] = ride.aboard
				? [`to ${ride.to.name}${then}`, ride.to.time, ride.to.was]
				: [`from ${ride.from.name} to ${ride.to.name}${then}`, ride.from.time, ride.from.was]
			// Beside one that will not run, the ride the time counts to is named first.
			const replaces = Array.some(found.rides, each => each !== ride && Option.isSome(each.failed))
			const facts = [
				...Array.flatMap(onwards, each =>
					Array.map(each.stand, part => (each === ride ? part : {...part, text: `${each.number} ${part.text}`}))
				),
				...Array.flatMap(found.rides, each => [
					// The ride it opens on says so as its time left.
					...pipe(
						each.failed,
						Option.filter(() => each !== ride),
						Option.map(text => ({text: `${each.number} ${text}`, tone: Option.some('error' as const)})),
						Option.toArray
					),
					...Option.toArray(each.change)
				])
			]
			// The worst first, so a phone that cuts the line still shows it.
			const told = [
				...(replaces ? [{text: ride.number, tone: Option.none()}] : []),
				...Array.filter(facts, fact => Option.contains(fact.tone, 'error')),
				...Array.filter(facts, fact => Option.contains(fact.tone, 'warning')),
				{
					text: Array.join(
						[
							...Option.toArray(ride.aboard ? Option.none() : ride.date),
							Array.join([...Option.toArray(was), time], ' → ')
						],
						' '
					),
					tone: Option.none()
				},
				...pipe(
					ride.stand,
					Array.take(1),
					Array.filter(part => Option.isNone(part.tone))
				),
				{text: replaces ? route : `${ride.number} ${route}`, tone: Option.none()}
			]
			return AnswerCard(h, {
				// Its number and times, then where to stand and sit, and at the end that it will not run or the time there is to change.
				body: AnswerRows(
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
				),
				detail: pipe(
					told,
					Array.map(fact => Told(h, fact)),
					Array.intersperse(' · ')
				),
				headline: found.left.spoken,
				marks: [Mark(h, appIcon('trips'))],
				// Only trouble has a colour in a chat, not that there is time.
				tone: Option.getOrUndefined(Option.filter(found.left.tone, tone => tone !== 'healthy'))
			})
		}
	})
}
