import {Array, DateTime, Duration, Function, Number, Option, Schema, String, Struct, pipe} from 'effect'

import {countFormat, countOf, listTitle, noneOf, spanOf} from '@deslop/components/format'
import {sectionOf, sections} from '@deslop/components/sections'
import type {Section, SectionLine} from '@deslop/components/sections'
import type {State} from '@deslop/components/tokens'

import type {TripsScreen} from '#app'

import type {DocumentId} from '#flights/contract.ts'
import {PLACE_WORDS} from '#flights/shared.ts'
import {TIGHT_CHANGE} from '#itinerary/screen.ts'
import type {Itinerary, Leg, TripDay, TripDocument} from '#itinerary/screen.ts'
import {postMove} from '#itinerary/shared.ts'

const WARNING: State = 'warning'

// What a changed value says to VoiceOver on the iPhone, where its highlight alone says it moved.
// What a travel day's own page is called, wherever it opens.
export const DAY_TITLE = 'Trip'

export function changedTo(value: string) {
	return `Changed to ${value}`
}

export function ticketOf(documents: readonly TripDocument[], chosen: Option.Option<DocumentId>) {
	if (documents.length === 1) return Array.head(documents)
	return Array.findFirst(documents, doc => Option.contains(chosen, doc.id))
}

// Whether a ticket opens here: kept on this device, or the server answers.
export function ticketNote(screen: TripsScreen, doc: TripDocument) {
	if (doc.saved) return Option.some('Saved offline')
	return Option.liftPredicate('Unavailable offline', () => screen.local)
}

// What Trips says with no train yet, and in a ticket's place when none is chosen or it needs the server, on the web and the iPhone.
export const TRIPS_WORDS = {
	chooseTicket: 'Choose a ticket',
	noTrips: {cause: 'Share a booking email, PDF or Wallet pass to Trips.', title: noneOf('trips')},
	reconnect: 'Reconnect to load this ticket.',
	search: 'Search trains'
} as const

// The trips the section menu shows: upcoming or past.
export type TripsTab = typeof TripsTab.Type
export const TripsTab = Schema.Literals(['upcoming', 'past'])

// Trips' sections, declared once: the web's sidebar, the iPhone's section menu, the G jumps and the empty states read them.
export const SECTIONS = sections([
	{id: 'upcoming', key: 'u', label: 'Upcoming', symbol: 'train.side.front.car'},
	{id: 'past', key: 'p', label: 'Past', symbol: 'clock.arrow.circlepath'}
] as const satisfies readonly Section<TripsTab>[])

// What the list is titled: its section, or `Results` while a search, which spans both sections, narrows it.
export function listTitleOf(section: TripsTab, query: string) {
	return listTitle(sectionOf(SECTIONS, section).label, query)
}

// What the search narrows the trips to: each travel day, kept whole, with a train whose stations or number hold the text, in the order given; every day while the search is empty.
export function matchingDays(days: readonly TripDay[], query: string) {
	const text = String.toLowerCase(String.trim(query))
	return Array.filter(days, day =>
		Array.some(day.legs, leg =>
			Array.some([leg.from, leg.to, leg.fromShort, leg.toShort, leg.number], field =>
				String.includes(String.toLowerCase(field), text)
			)
		)
	)
}

// The days a section lists: a search looks through upcoming and past alike, otherwise the section's own.
export function shownDays(flights: Itinerary, section: TripsTab, query: string) {
	if (String.isNonEmpty(String.trim(query))) return matchingDays([...flights.upcoming, ...flights.past], query)
	return section === 'past' ? flights.past : flights.upcoming
}

// Where a train is boarded: its platform, moved as `Platform 7 → 12`.
export function platformOf(leg: Leg) {
	return Option.map(leg.gate, gate =>
		Option.match(gate.previous, {
			onNone: () => `${gate.label} ${gate.value}`,
			onSome: previous => postMove(gate.label, previous, gate.value)
		})
	)
}

// Where the travellers sit, in one figure: `Coach 3 · 12A`, `Coach 3`, `Seat 12A`, or `—` with nothing booked.
export function seatingOf(leg: Leg) {
	return Option.match(leg.carriage, {
		onNone: () => Option.match(leg.seat, {onNone: Function.constant('—'), onSome: seat => `Seat ${seat}`}),
		onSome: coach =>
			Option.match(leg.seat, {
				onNone: () => PLACE_WORDS.coach(coach),
				onSome: seat => `${PLACE_WORDS.coach(coach)} · ${seat}`
			})
	})
}

// The ink a time takes: the error's for a train that will not run, the warning's for one that moved.
function timeTone(options: {readonly error: boolean; readonly moved: boolean}) {
	if (options.error) return Option.some<State>('error')
	return Option.liftPredicate(WARNING, () => options.moved)
}

// The state word a train's line leads with, in its state's ink: what went wrong, how late it runs, a change that shrank, where it is, else on time while a report says so.
export function leadOf(leg: Leg) {
	const late = Option.filter(leg.late, minutes => minutes >= 1)
	if (leg.state.state === 'error') return Option.some({state: leg.state.state, text: leg.state.text})
	if (Option.isSome(late)) return Option.map(leg.lateText, text => ({state: WARNING, text}))
	if (Option.exists(leg.onward, Struct.get('tight'))) return Option.some({state: WARNING, text: TIGHT_CHANGE})
	if (String.isNonEmpty(leg.state.text)) return Option.some({state: leg.state.state, text: leg.state.text})
	return Option.map(leg.lateText, text => ({state: leg.state.state, text}))
}

// One train as every surface's row draws it: its cities, a line led by its state word with its number and platform, and trailing its departure over its coach and seat. A list never drops any of these, however narrow.
export function rowOf(leg: Leg) {
	const lead = leadOf(leg)
	const platform = platformOf(leg)
	const places = seatingOf(leg)
	const said = Option.map(lead, Struct.get('text'))
	return {
		id: leg.id,
		// VoiceOver and the screen reader hear the row as one sentence, its seat named.
		label: Array.join(
			[
				`${leg.from} → ${leg.to}`,
				...Option.toArray(said),
				leg.number,
				...Option.toArray(platform),
				`departs ${leg.departs}`,
				...Array.filter([places], found => found !== '—')
			],
			', '
		),
		lead,
		line: Array.join([...Option.toArray(said), leg.number, ...Option.toArray(platform)], ' · '),
		places,
		symbol: leg.symbol,
		time: leg.departs,
		timeTone: timeTone({error: leg.state.state === 'error', moved: leg.departsChanged || leg.arrivesChanged}),
		title: leg.route
	}
}

// How long is left: until it leaves, then on board; what went wrong for a train that will not run.
function remainingOf(leg: Leg, now: DateTime.Utc) {
	if (leg.state.state === 'error') return leg.state.text
	if (leg.past) return 'Arrived'
	const wait = DateTime.distance(now, leg.departsAt)
	if (DateTime.isGreaterThanOrEqualTo(now, leg.departsAt)) {
		return `${spanOf(DateTime.distance(now, leg.arrivesAt))} to go`
	}
	// Two days out the hours stop meaning anything, so the wait counts whole days.
	if (Duration.isGreaterThanOrEqualTo(wait, Duration.days(2))) {
		return `Leaves in ${countOf(Number.round(Duration.toDays(wait), 0), 'day', 'days')}`
	}
	return `Leaves in ${spanOf(wait)}`
}

function heroOf(day: TripDay, leg: Leg, now: DateTime.Utc) {
	const position = pipe(
		day.legs,
		Array.findFirstIndex(found => found.id === leg.id),
		Option.getOrElse(Function.constant(0))
	)
	const span = Duration.toMillis(DateTime.distance(leg.departsAt, leg.arrivesAt))
	const gone = Duration.toMillis(DateTime.distance(leg.departsAt, now))
	const error = leg.state.state === 'error'
	const order = `Train ${countFormat.format(Number.increment(position))} of ${countFormat.format(day.legs.length)}`
	const seats = pipe(leg.seat, Option.map(String.split(', ')), Option.getOrElse(Array.empty<string>))
	const coach = Array.filter(
		[
			{
				label: 'Coach',
				tone: Option.none<State>(),
				value: Option.getOrElse(leg.carriage, Function.constant('—')),
				was: Option.none<string>()
			}
		],
		() => leg.mode === 'train'
	)
	return {
		// The day it belongs to, as its title and date: `Today · Thu 18 Dec`. The stations stand under the times, so the line never wraps on a folded phone.
		heading: Array.join(Array.dedupe([day.title, day.date]), ' · '),
		id: leg.id,
		// How late it runs, beside the bar, in the warning ink while it is late.
		lateness: Option.map(leg.lateText, text => ({
			state: timeTone({error: false, moved: Option.exists(leg.late, minutes => minutes >= 1)}),
			text
		})),
		// How far along it is, empty until it leaves and full once it arrives, so the bar never comes and goes.
		progress: span > 0 ? Number.clamp(gone / span, {maximum: 1, minimum: 0}) : 0,
		// Under the bar: how long is left on board, or until it leaves.
		remaining: remainingOf(leg, now),
		service: Array.join([leg.number, day.legs.length === 1 ? 'Direct' : order, leg.duration], ' · '),
		state: Option.liftPredicate({state: leg.state.state, text: leg.state.text}, found => String.isNonEmpty(found.text)),
		symbol: leg.symbol,
		// The answers the card exists for, always in their places: the platform, the coach on a train and the seat, `—` until known.
		tiles: [
			{
				label: Option.match(leg.gate, {onNone: () => leg.post, onSome: Struct.get('label')}),
				tone: timeTone({error: false, moved: Option.exists(leg.gate, Struct.get('changed'))}),
				value: Option.match(leg.gate, {onNone: Function.constant('—'), onSome: Struct.get('value')}),
				was: Option.flatMap(leg.gate, Struct.get('previous'))
			},
			...coach,
			{
				label: seats.length > 1 ? 'Seats' : 'Seat',
				tone: Option.none<State>(),
				value: Option.getOrElse(leg.seat, Function.constant('—')),
				was: Option.none<string>()
			}
		],
		times: [
			{
				label: 'Departs',
				place: leg.from,
				tone: timeTone({error, moved: leg.departsChanged}),
				value: leg.departs,
				was: leg.departsWas
			},
			{
				label: 'Arrives',
				place: leg.to,
				tone: timeTone({error, moved: leg.arrivesChanged}),
				value: leg.arrives,
				was: leg.arrivesWas
			}
		]
	}
}

export type NextTrain = ReturnType<typeof heroOf>

// The train the home leads with: the first coming day's train under way or next to leave.
export function nextTrainOf(flights: Itinerary, now: DateTime.Utc) {
	return Option.flatMap(Array.head(flights.upcoming), day =>
		pipe(
			day.legs,
			Array.findFirst(leg => leg.id === day.active),
			Option.orElse(() => Array.head(day.legs)),
			Option.map(leg => heroOf(day, leg, now))
		)
	)
}

// What each section says about itself: how many trips it holds after its label (none when it holds none), and under the upcoming one when the next train leaves and how late it runs.
export function sectionLine(flights: Option.Option<Itinerary>, now: DateTime.Utc) {
	return (id: TripsTab) =>
		({
			figure: pipe(
				flights,
				Option.map(found => (id === 'past' ? found.past : found.upcoming).length),
				Option.filter(count => count > 0),
				Option.map(count => countFormat.format(count))
			),
			summary: pipe(
				flights,
				Option.filter(() => id === 'upcoming'),
				Option.flatMap(found => nextTrainOf(found, now)),
				Option.map(train =>
					Array.join(
						[
							...pipe(train.times, Array.take(1), Array.map(Struct.get('value'))),
							...Option.toArray(Option.map(train.lateness, Struct.get('text')))
						],
						' · '
					)
				)
			)
		}) satisfies SectionLine
}
