import {Array, Duration, Function, Option, Predicate, String, Struct, pipe} from 'effect'

import {noneFor, noneOf, spanOf} from '@deslop/components/format'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import type {State} from '@deslop/components/tokens'
import {Timeline, Stop} from '@deslop/components/web/chart'
import type {StopPlaceOptions} from '@deslop/components/web/chart'
import {Button} from '@deslop/components/web/controls'
import {Wrap, Block, BlockLabel, PreviewImage} from '@deslop/components/web/detail'
import {Empty} from '@deslop/components/web/feedback'
import {Headline} from '@deslop/components/web/headline'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {RouteStrip} from '@deslop/components/web/route'
import {Chip, Mark} from '@deslop/components/web/status'
import {Cell, Meta, RowTarget, Table, TableGroup, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions, Target} from '@deslop/components/web/table'
import {TicketOpen} from '@deslop/components/web/ticket-strip'

import type {TripsScreen} from '#app'

import {DAY_TITLE, TRIPS_SYMBOL, TRIPS_WORDS, changedTo, rowOf, shownDays} from './screen.ts'
import type {NextTrain} from './screen.ts'

import type {FlightId} from '#flights/contract.ts'
import {PLACE_WORDS, line} from '#flights/shared.ts'
import {TripsRoute, dayRoute} from '#itinerary/contract.ts'
import {TIGHT_CHANGE} from '#itinerary/screen.ts'
import type {Itinerary, Leg, LegState} from '#itinerary/screen.ts'
import {postShort, postWas} from '#itinerary/shared.ts'

const COMPACT = {
	leg: {label: 'Train', width: 'minmax(0, 1fr)'},
	places: {end: true, label: 'Seat', width: 'minmax(48px, max-content)'},
	time: {end: true, label: 'Departs', width: '56px'}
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
	// Its number, ride and places as a board prints them: `AR 9713 · 1 h 12 min · C8 · 7B`.
	const service = line([
		Option.some(leg.numberChanged ? changedTo(leg.number) : leg.number),
		Option.liftPredicate(leg.duration, String.isNonEmpty),
		Option.map(leg.carriage, carriage => `C${carriage}`),
		leg.seat,
		Option.map(leg.boarding, time => (leg.boardingChanged ? `Boards ${time}, moved` : `Boards ${time}`))
	])
	// Its platform as a board prints it, `P6 was P4`.
	const platform = Option.map(leg.gate, gate =>
		Option.match(gate.previous, {
			onNone: () => postShort(gate.label, gate.value),
			onSome: previous => postWas(gate.label, previous, gate.value)
		})
	)
	// How late it runs, `+12 min`, after the booked time it left.
	const late = pipe(
		leg.late,
		Option.filter(minutes => minutes >= 1),
		Option.map(minutes => `+${spanOf(Duration.minutes(minutes))}`)
	)
	function delay(booked: Option.Option<string>) {
		return Option.map(late, text => line([Option.some(text), Option.map(booked, was => `booked ${was}`)]))
	}
	return [
		Stop(h, {
			key: `${leg.id}:from`,
			lines: Array.getSomes([
				platform,
				Option.some(service),
				Option.filter(delay(leg.departsWas), () => !leg.inFlight)
			]),
			place: mapPlace(leg.from, leg.fromMapUrl),
			time: leg.departs,
			tone: stopTone(leg.state.state, {moved: leg.departsChanged || Option.exists(leg.gate, Struct.get('changed'))}),
			trailing: String.isNonEmpty(leg.state.text) && Wrap(h).children(stateChip(h, leg.state))
		}),
		Stop(h, {
			key: `${leg.id}:to`,
			lines: Array.getSomes([
				Option.map(leg.arrivalPlatform, value => postShort('Platform', value)),
				Option.filter(delay(leg.arrivesWas), () => leg.inFlight)
			]),
			place: mapPlace(leg.to, leg.toMapUrl),
			time: leg.arrives,
			tone: stopTone(leg.state.state, {moved: leg.arrivesChanged})
		}),
		...Option.toArray(
			Option.map(leg.onward, change =>
				Stop(h, {
					key: `${leg.id}:change`,
					lines: [
						line([
							Option.some(String.replace(change.instruction, /^Platform /u, 'P')),
							Option.liftPredicate(change.wait, String.isNonEmpty)
						])
					],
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

// What a press on the next train's card opens in place, as a row's select opens it: no page load.
export type CardOpening = (button: ReturnType<typeof Button<never>>) => ReturnType<typeof Button<never>>

// The board the home leads with while a train is within a day of leaving, as the iPhone's board: its number and countdown, the actual departure large beside the booked one struck and how late it runs, its stations, the platform with the one it moved from, the coach and seat, and the day drawn to scale. Nothing carries a label. Its day and ticket open from it in place.
export function boardHeadline(
	h: WebHost,
	train: NextTrain,
	links: {readonly day: Option.Option<CardOpening>; readonly screen?: TripsScreen | undefined}
) {
	return Headline(h, 'next', {
		after: [
			...Option.toArray(
				Option.map(Option.fromUndefinedOr(links.screen), screen =>
					Option.getOrUndefined(
						Option.map(screen.preview.gate, gate =>
							screen.preview
								.zoom(TicketOpen(h, 'Zoom departure code', {code: true}), 'click', gate.id, true)
								.children(PreviewImage(h, {alt: 'Departure code', src: gate.src}))
						)
					)
				)
			),
			RouteStrip(h, train.route),
			Wrap(h).children(...Option.toArray(Option.map(links.day, open => open(Button(h).key('day')).children(DAY_TITLE))))
		],
		facts: [
			...Option.toArray(
				Option.map(train.platform, platform => ({
					key: 'platform',
					label: 'Platform',
					tone: Option.isSome(platform.was) ? ('warning' as const) : undefined,
					value: platform.value,
					was: Option.getOrUndefined(platform.was)
				}))
			),
			...Option.toArray(Option.map(train.places, places => ({key: 'places', label: 'Seat', value: places})))
		],
		figure: {
			delta: Option.getOrUndefined(Option.map(train.delay, text => ({text, tone: 'warning' as const}))),
			tone: Option.getOrUndefined(train.departure.tone),
			value: train.departure.value,
			was: Option.getOrUndefined(train.departure.was)
		},
		label: train.heading,
		lead: Mark(h, {symbol: train.symbol}),
		note: train.stations,
		title: Array.headNonEmpty(String.split(train.service, ' · ')),
		trailing: {
			text: train.countdown,
			tone: Option.exists(train.state, found => found.state === 'error') ? 'error' : undefined
		}
	})
}

// What a row opens, from the page's screen: the train's day beside the list, none in a read-only MCP view.
export type RowOpeningOptions = {
	readonly current: Option.Option<FlightId>
	readonly target?: ((id: FlightId) => Target<never>) | undefined
}

// A day as a table groups it: its title, how long it takes, and the trains it lists.
export type DayRows = {
	readonly destination: string
	readonly duration: string
	readonly id: string
	readonly legs: readonly Leg[]
	readonly title: string
}

// The coming trains one line each under their day, as a departures list sets them: the stations' short names, when it leaves and where its travellers sit; trouble takes the line's state ink, under the names where the column is narrow, so the names keep the row's width.
function comingTable(
	h: WebHost,
	days: readonly (DayRows & {readonly date: string})[],
	opening: RowOpeningOptions & {readonly key: string}
) {
	return Table(h, {
		columns: [COMPACT.leg, COMPACT.time, COMPACT.places],
		groups: Array.map(days, day =>
			TableGroup(h, {
				key: day.id,
				rows: Array.map(day.legs, leg => {
					const row = rowOf(leg)
					const name = `${leg.fromShort} → ${leg.toShort}`
					return TableRow(h, {key: leg.id}).children(
						Cell(h, COMPACT.leg, {code: true, name: true}).children(
							Predicate.isUndefined(opening.target)
								? Text(h, {text: name})
								: RowTarget(h, opening.target(leg.id), {
										current: Option.contains(opening.current, leg.id),
										label: row.label
									}).children(Text(h, {text: name})),
							...pipe(
								row.lead,
								Option.filter(lead => lead.state === 'error' || lead.state === 'warning'),
								Option.map(lead => Meta(h, lead.text, Option.none(), {tone: lead.state})),
								Option.toArray
							)
						),
						Cell(h, COMPACT.time).children(Text(h, {text: row.time, tone: Option.getOrUndefined(row.timeTone)})),
						Cell(h, COMPACT.places).children(Text(h, {text: Option.getOrElse(leg.seat, Function.constant(''))}))
					)
				}),
				title: Array.join(Array.dedupe([day.title, day.date]), ' · ')
			})
		),
		headless: true,
		key: opening.key,
		label: 'Trains'
	})
}

// The upcoming trips as the home and its MCP view show them: the next train's board while it is within a day, then every coming train but that one, one line each.
export function upcomingPage(
	h: WebHost,
	flights: Itinerary,
	train: Option.Option<NextTrain>,
	opening: RowOpeningOptions & {
		readonly day?: ((id: FlightId) => CardOpening) | undefined
		readonly screen?: TripsScreen | undefined
	}
) {
	if (Array.isReadonlyArrayEmpty(flights.upcoming)) {
		return [
			Empty(h, {
				symbol: TRIPS_SYMBOL,
				...(flights.count === 0 ? TRIPS_WORDS.noTrips : {title: noneOf('upcoming trips')})
			})
		]
	}
	const leading = Option.filter(train, Struct.get('soon'))
	const shown = Option.map(leading, Struct.get('id'))
	const later = Array.flatMap(flights.upcoming, day => {
		// Under the board, neither its train nor one that already arrived.
		const legs = Array.filter(day.legs, leg => Option.isNone(shown) || (!leg.past && !Option.contains(shown, leg.id)))
		return Array.isReadonlyArrayEmpty(legs) ? [] : [{...day, legs}]
	})
	return [
		...Option.toArray(
			Option.map(leading, found =>
				boardHeadline(h, found, {
					// Its day, with the rail, the booking and the delete, opens from the card as a row opens it.
					day: Predicate.isUndefined(opening.day) ? Option.none() : Option.some(opening.day(found.id)),
					screen: opening.screen
				})
			)
		),
		Array.isReadonlyArrayNonEmpty(later) && comingTable(h, later, {...opening, key: 'later'})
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
	const days = shownDays(flights, screen.query)
	if (Array.isReadonlyArrayEmpty(days.upcoming) && Array.isReadonlyArrayEmpty(days.past)) {
		return searching
			? Empty(h, {symbol: STATE_SYMBOLS.search, title: noneFor('trains', String.trim(screen.query))})
			: Empty(h, {...TRIPS_WORDS.noTrips, symbol: TRIPS_SYMBOL})
	}
	function heading(label: string) {
		return Block(h, {flush: true, key: label}).children(BlockLabel(h, {label}))
	}
	const upcoming = searching
		? [comingTable(h, days.upcoming, {...opening, key: 'found'})]
		: upcomingPage(h, flights, screen.nextTrain, {
				...opening,
				day: id => button => screen.openCard(button, 'click', id, false),
				screen
			})
	return [
		Array.isReadonlyArrayNonEmpty(days.upcoming) && heading('Upcoming'),
		...(Array.isReadonlyArrayEmpty(days.upcoming) ? [] : upcoming),
		Array.isReadonlyArrayNonEmpty(days.past) && heading('Past'),
		Array.isReadonlyArrayNonEmpty(days.past) && comingTable(h, days.past, {...opening, key: 'past'})
	]
}
