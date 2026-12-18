import {Array, Option, Predicate, String, Struct} from 'effect'

import {noneFor, noneOf} from '@deslop/components/format'
import {STATE_SYMBOLS, sectionOf} from '@deslop/components/sections'
import type {State} from '@deslop/components/tokens'
import {Timeline, Stop} from '@deslop/components/web/chart'
import type {StopPlaceOptions} from '@deslop/components/web/chart'
import {LinkButton} from '@deslop/components/web/controls'
import {Block, BlockLabel, Readouts, Wrap} from '@deslop/components/web/detail'
import {Empty} from '@deslop/components/web/feedback'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Chip, Mark, meter} from '@deslop/components/web/status'
import {Cell, Meta, RowTarget, Table, TableGroup, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions, Target} from '@deslop/components/web/table'

import type {TripsScreen} from '#app'

import {DAY_TITLE, SECTIONS, TRIPS_WORDS, changedTo, platformOf, rowOf, shownDays} from './screen.ts'
import type {NextTrain, TripsTab} from './screen.ts'

import type {FlightId} from '#flights/contract.ts'
import {PLACE_WORDS, line} from '#flights/shared.ts'
import {TripsRoute, dayRoute} from '#itinerary/contract.ts'
import {TIGHT_CHANGE} from '#itinerary/screen.ts'
import type {Itinerary, Leg, LegState} from '#itinerary/screen.ts'

// A leg's row, by train, plane or bus alike: its stations and line, then its departure and where its travellers sit, both always shown.
const COLUMNS = {
	leg: {label: 'Train', width: 'minmax(0, 1fr)'},
	places: {end: true, label: 'Seat', width: 'minmax(72px, max-content)'},
	time: {end: true, label: 'Departs', width: '72px'}
} satisfies Record<string, ColumnOptions>

// Only a state with words is worth a chip: a coming train on time stays unmarked.
export function stateChip(h: WebHost, state: LegState) {
	return String.isNonEmpty(state.text) && Chip(h, {label: state.text, tone: state.state})
}

function mapPlace(name: string, href: string) {
	return {link: {href, label: PLACE_WORDS.maps(name), title: `${name} · Apple Maps`}, name} satisfies StopPlaceOptions
}

function stopTone(state: State, options: {readonly moved: boolean}) {
	if (state === 'error') return 'error'
	return options.moved ? 'warning' : undefined
}

// One train down the rail: where it leaves with its platform, its number, coach and seat, how late it runs, where it arrives, and the change to the next train.
export function legStops(h: WebHost, leg: Leg) {
	const service = line([
		Option.some(leg.numberChanged ? changedTo(leg.number) : leg.number),
		Option.liftPredicate(leg.duration, String.isNonEmpty),
		Option.map(leg.carriage, PLACE_WORDS.coach),
		Option.map(leg.seat, value => `Seat ${value}`),
		Option.map(leg.boarding, time => (leg.boardingChanged ? `Boards ${time}, moved` : `Boards ${time}`))
	])
	const platform = platformOf(leg)
	const late = Option.filter(leg.late, minutes => minutes >= 1)
	return [
		Stop(h, {
			key: `${leg.id}:from`,
			lines: Array.getSomes([
				platform,
				Option.some(service),
				Option.map(leg.departsWas, was => `Booked ${was}`),
				Option.flatMap(late, () => Option.filter(leg.lateText, () => !leg.inFlight))
			]),
			place: mapPlace(leg.from, leg.fromMapUrl),
			time: leg.departs,
			tone: stopTone(leg.state.state, {moved: leg.departsChanged || Option.exists(leg.gate, Struct.get('changed'))}),
			trailing: String.isNonEmpty(leg.state.text) && Wrap(h).children(stateChip(h, leg.state))
		}),
		Stop(h, {
			key: `${leg.id}:to`,
			lines: Array.getSomes([
				Option.map(leg.arrivalPlatform, value => `Platform ${value}`),
				Option.map(leg.arrivesWas, was => `Booked ${was}`),
				Option.flatMap(late, () => Option.filter(leg.lateText, () => leg.inFlight))
			]),
			place: mapPlace(leg.to, leg.toMapUrl),
			time: leg.arrives,
			tone: stopTone(leg.state.state, {moved: leg.arrivesChanged})
		}),
		...Option.toArray(
			Option.map(leg.onward, change =>
				Stop(h, {
					key: `${leg.id}:change`,
					lines: [line([Option.some(change.instruction), Option.liftPredicate(change.wait, String.isNonEmpty)])],
					minor: true,
					time: '',
					tone: change.tight ? 'warning' : undefined,
					trailing: change.tight && Wrap(h).children(Chip(h, {label: TIGHT_CHANGE, tone: 'warning'}))
				})
			)
		)
	]
}

// A travel day's trains on one rail.
export function dayTimeline(h: WebHost, legs: readonly Leg[]) {
	return Timeline(h, 'Timeline').children(Array.flatMap(legs, leg => legStops(h, leg)))
}

// The train the home leads with, the answers it exists for in their places: its day, number, state and times, the booked time struck beside a late one, how far along it is and how late, then its platform, coach and seat. Its ticket opens from the card.
export function heroCard(
	h: WebHost,
	train: NextTrain,
	links: {readonly day: Option.Option<string>; readonly ticket: Option.Option<string>}
) {
	return Block(h, {key: 'next', label: train.heading, stack: true}).children(
		BlockLabel(h, {
			label: train.heading,
			lead: Mark(h, {symbol: train.symbol}),
			trailing: Wrap(h).children(
				...Option.toArray(Option.map(links.ticket, href => LinkButton(h, {href}).children('Ticket'))),
				...Option.toArray(Option.map(links.day, href => LinkButton(h, {href}).children(DAY_TITLE)))
			)
		}),
		// The service with its state beside it, as a row carries its state on its line.
		Wrap(h).children(
			Meta(h, train.service),
			...Option.toArray(Option.map(train.state, state => Chip(h, {label: state.text, tone: state.state})))
		),
		Readouts(
			h,
			'times',
			Array.map(train.times, time => ({
				label: time.label,
				note: time.place,
				tone: Option.getOrUndefined(time.tone),
				value: time.value,
				was: Option.getOrUndefined(time.was)
			}))
		),
		meter(h, train.progress, {label: train.remaining, span: true, tone: 'ink'}),
		Wrap(h).children(
			Text(h, {text: train.remaining}),
			...Option.toArray(
				Option.map(train.lateness, lateness =>
					Text(h, {text: lateness.text, tone: Option.getOrUndefined(lateness.state)})
				)
			)
		),
		Readouts(
			h,
			'places',
			Array.map(train.tiles, tile => ({
				label: tile.label,
				tone: Option.getOrUndefined(tile.tone),
				value: tile.value,
				was: Option.getOrUndefined(tile.was)
			}))
		)
	)
}

// What a row opens, from the page's screen: the train's day beside the list, none in a read-only MCP view.
export type RowOpeningOptions = {
	readonly current: Option.Option<FlightId>
	readonly target?: ((id: FlightId) => Target<never>) | undefined
}

function trainRow(h: WebHost, leg: Leg, opening: RowOpeningOptions) {
	const row = rowOf(leg)
	return TableRow(h, {key: leg.id}).children(
		Cell(h, COLUMNS.leg, {name: true}).children(
			Mark(h, {symbol: row.symbol}),
			Predicate.isUndefined(opening.target)
				? Text(h, {ends: true, text: row.title})
				: RowTarget(h, opening.target(leg.id), {
						current: Option.contains(opening.current, leg.id),
						label: row.label
					}).children(Text(h, {ends: true, text: row.title})),
			Meta(h, row.line)
		),
		Cell(h, COLUMNS.time).children(Text(h, {text: row.time, tone: Option.getOrUndefined(row.timeTone)})),
		Cell(h, COLUMNS.places).children(Text(h, {text: row.places}))
	)
}

// A day as a table groups it: its title, how long it takes, and the trains it lists.
export type DayRows = {
	readonly destination: string
	readonly duration: string
	readonly id: string
	readonly legs: readonly Leg[]
	readonly title: string
}

// The days' legs, each day under its title with how long it takes; a leg opens its day.
export function legsTable(h: WebHost, days: readonly DayRows[], opening: RowOpeningOptions & {readonly key: string}) {
	return Table(h, {
		columns: [COLUMNS.leg, COLUMNS.time, COLUMNS.places],
		groups: Array.map(days, day =>
			TableGroup(h, {
				key: day.id,
				rows: Array.map(day.legs, leg => trainRow(h, leg, opening)),
				title: PLACE_WORDS.day(day),
				trailing: day.duration
			})
		),
		key: opening.key,
		label: 'Trains'
	})
}

// What a section says with no train to show: none saved at all, with how to add one, or none in it.
export function noTrips(h: WebHost, flights: Pick<Itinerary, 'count'>, section: TripsTab) {
	const symbol = sectionOf(SECTIONS, section).symbol
	if (flights.count === 0) return Empty(h, {...TRIPS_WORDS.noTrips, symbol})
	return Empty(h, {symbol, title: noneOf(section === 'past' ? 'past trips' : 'upcoming trips')})
}

// The upcoming trips as the home and its MCP view show them: the next train's card, then every coming day's trains but that one.
export function upcomingPage(
	h: WebHost,
	flights: Itinerary,
	train: Option.Option<NextTrain>,
	opening: RowOpeningOptions & {readonly ticket?: ((id: FlightId) => Option.Option<string>) | undefined}
) {
	if (Array.isReadonlyArrayEmpty(flights.upcoming)) return [noTrips(h, flights, 'upcoming')]
	const shown = Option.map(train, Struct.get('id'))
	const later = Array.flatMap(flights.upcoming, day => {
		const legs = Array.filter(day.legs, leg => !Option.contains(shown, leg.id))
		return Array.isReadonlyArrayEmpty(legs) ? [] : [{...day, legs}]
	})
	return [
		...Option.toArray(
			Option.map(train, found =>
				heroCard(h, found, {
					// Its day, with the rail, the booking and the delete, opens from the card as a row opens it.
					day: Predicate.isUndefined(opening.target) ? Option.none() : Option.some(opening.target(found.id).href),
					ticket: Predicate.isUndefined(opening.ticket) ? Option.none() : opening.ticket(found.id)
				})
			)
		),
		Array.isReadonlyArrayNonEmpty(later) && legsTable(h, later, {...opening, key: 'later'})
	]
}

// The list's content: a search across both sections, else the section's trains, the upcoming ones led by the next train's card.
export function directory(h: WebHost, flights: Itinerary, screen: TripsScreen) {
	const opening = {
		current: screen.defaultId,
		target: (id: FlightId) => ({
			href: TripsRoute.print(dayRoute(id)),
			open: (link: Parameters<Target<never>['open']>[0]) => screen.selection.select(link, ROW_OPEN, id)
		})
	} satisfies RowOpeningOptions
	const searching = String.isNonEmpty(String.trim(screen.query))
	if (!searching && screen.section === 'upcoming') {
		return upcomingPage(h, flights, screen.nextTrain, {
			...opening,
			ticket: id =>
				Option.liftPredicate(
					TripsRoute.print(TripsRoute.Day({params: {id}, search: {ticket: Option.some('open')}})),
					() => screen.ticketed(id)
				)
		})
	}
	const days = shownDays(flights, screen.section, screen.query)
	if (Array.isReadonlyArrayEmpty(days)) {
		return searching
			? Empty(h, {symbol: STATE_SYMBOLS.search, title: noneFor('trains', String.trim(screen.query))})
			: noTrips(h, flights, screen.section)
	}
	return legsTable(h, days, {...opening, key: searching ? 'found' : screen.section})
}
