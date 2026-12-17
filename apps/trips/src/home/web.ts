import {Array, Number, Option, Predicate, String, Struct} from 'effect'

import {countOf, noneOf} from '@deslop/components/format'
import type {State} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import {Timeline, Stop} from '@deslop/components/web/chart'
import type {StopPlaceOptions} from '@deslop/components/web/chart'
import {Button, IconButton, SegmentButton, Segmented} from '@deslop/components/web/controls'
import {Block, BlockLabel, Wrap} from '@deslop/components/web/detail'
import {Empty} from '@deslop/components/web/feedback'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Chip, Mark} from '@deslop/components/web/status'
import {Cell, Meta, RowTarget, Table, TableGroup, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'

import type {TripsScreen} from '#app'

import {boardingOrder, cardOf, TRIPS_WORDS} from './screen.ts'

import {line, PLACE_WORDS} from '#flights/shared.ts'
import {TripsRoute, legRoute} from '#itinerary/contract.ts'
import {TIGHT_CHANGE} from '#itinerary/screen.ts'
import type {Itinerary, Leg, LegState} from '#itinerary/screen.ts'

const ROUTE = {label: 'Route', width: 'minmax(0, 1fr)'} satisfies ColumnOptions
const TIME = {label: 'Time', width: '112px'} satisfies ColumnOptions
const GATE = {label: 'Gate', optional: true, width: '104px'} satisfies ColumnOptions
const STATUS = {label: 'Status', optional: true, width: 'max-content'} satisfies ColumnOptions

// Only a state with words is worth a chip: a coming leg on time stays unmarked.
export function stateChip(h: WebHost, state: LegState) {
	return String.isNonEmpty(state.text) && Chip(h, {label: state.text, tone: state.state})
}

// A changed value says so in words, since the rail's mark only shows that something moved.
function changed(text: string, options: {readonly moved: boolean}) {
	return options.moved ? `${text} · changed` : text
}

function mapPlace(name: string, href: string) {
	return {link: {href, label: PLACE_WORDS.maps(name), title: `${name} · Apple Maps`}, name} satisfies StopPlaceOptions
}

function stopTone(state: State, options: {readonly moved: boolean}) {
	if (state === 'error') return 'error'
	return options.moved ? 'warning' : undefined
}

// One leg down the rail: where it leaves with its gate and service, the stops it makes when opened, where it arrives, and the change to the next leg.
export function legStops(
	h: WebHost,
	leg: Leg,
	options: {
		readonly expandedStops?: boolean
		readonly onDelete?: TripsScreen['legAction']
		readonly onToggleStops?: TripsScreen['toggleStops']
	} = {}
) {
	const stopsOpen = options.expandedStops === true
	const toggles = Array.isReadonlyArrayNonEmpty(leg.stops) && Predicate.isNotUndefined(options.onToggleStops)
	const service = Array.join(
		Array.getSomes([
			Option.some(changed(leg.number, {moved: leg.numberChanged})),
			Option.liftPredicate(leg.duration, String.isNonEmpty),
			Option.map(leg.carriage, PLACE_WORDS.coach),
			Option.map(leg.seat, value => `Seat ${value}`),
			Option.map(leg.boarding, time => changed(`Boards ${time}`, {moved: leg.boardingChanged}))
		]),
		' · '
	)
	const departureMoved =
		leg.departsChanged || leg.numberChanged || leg.boardingChanged || Option.exists(leg.gate, Struct.get('changed'))
	return [
		Stop(h, {
			key: `${leg.id}:from`,
			lines: Array.getSomes([
				Option.map(leg.gate, gate => changed(`${gate.label} ${gate.value}`, {moved: gate.changed})),
				Option.liftPredicate('Departure time changed', () => leg.departsChanged),
				Option.some(service)
			]),
			place: mapPlace(leg.from, leg.fromMapUrl),
			time: leg.departs,
			tone: stopTone(leg.state.state, {moved: departureMoved}),
			trailing:
				(String.isNonEmpty(leg.state.text) || toggles || Predicate.isNotUndefined(options.onDelete)) &&
				Wrap(h).children(
					stateChip(h, leg.state),
					toggles &&
						options
							.onToggleStops(
								Button(h, {variant: 'ghost'}).attr('aria-expanded', stopsOpen ? 'true' : 'false'),
								'click',
								leg.id
							)
							.children(countOf(leg.stops.length, 'stop', 'stops'), Icon(h, 'chevron.down', 14)),
					// Each leg of the day deletes on its own, without opening it first.
					Predicate.isNotUndefined(options.onDelete) &&
						options.onDelete(
							IconButton(h, {danger: true, label: `Delete ${leg.number}`, symbol: 'trash'}),
							'click',
							() => Option.some(leg.id)
						)
				)
		}),
		...(stopsOpen
			? Array.map(leg.stops, stop =>
					Stop(h, {key: `${leg.id}:${stop.id}`, lines: [stop.name], minor: true, time: stop.time})
				)
			: []),
		Stop(h, {
			key: `${leg.id}:to`,
			lines: Array.getSomes([
				Option.liftPredicate('Arrival time changed', () => leg.arrivesChanged),
				Option.map(leg.arrivalPlatform, platform => `Platform ${platform}`)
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
					// A change that shrank says so in words, as the leg's row in the list does.
					trailing: change.tight && Wrap(h).children(Chip(h, {label: TIGHT_CHANGE, tone: 'warning'}))
				})
			)
		)
	]
}

// A travel day's legs on one rail.
export function dayTimeline(
	h: WebHost,
	legs: readonly Leg[],
	options: {
		readonly expanded?: readonly string[]
		readonly onDelete?: TripsScreen['legAction']
		readonly onToggleStops?: TripsScreen['toggleStops']
	} = {}
) {
	return Timeline(h, 'Timeline').children(
		Array.flatMap(legs, leg =>
			legStops(h, leg, {
				expandedStops: Array.contains(options.expanded ?? [], leg.id),
				...(Predicate.isNotUndefined(options.onDelete) && {onDelete: options.onDelete}),
				...(Predicate.isNotUndefined(options.onToggleStops) && {onToggleStops: options.onToggleStops})
			})
		)
	)
}

// A travel day's whole rail in its own block, as the open day shows it; among several days, titled as the list titles its group.
export function dayBlock(
	h: WebHost,
	day: {readonly id: string; readonly legs: readonly Leg[]},
	options: {
		readonly expanded?: readonly string[]
		readonly onDelete?: TripsScreen['legAction']
		readonly onToggleStops?: TripsScreen['toggleStops']
		readonly title?: string
	} = {}
) {
	return Block(h, {key: `day:${day.id}`, label: options.title}).children(
		Predicate.isNotUndefined(options.title) && BlockLabel(h, {label: options.title}),
		dayTimeline(h, day.legs, options)
	)
}

function legRow(h: WebHost, leg: Leg, screen: TripsScreen) {
	const card = cardOf(leg)
	const timeTone = leg.state.state === 'error' ? 'error' : undefined
	const moved = leg.departsChanged || leg.arrivesChanged || Option.isSome(card.warning)
	return TableRow(h, {key: leg.id}).children(
		Cell(h, ROUTE, {name: true}).children(
			Mark(h, {symbol: leg.symbol}),
			RowTarget(
				h,
				{href: TripsRoute.print(legRoute(leg.id)), open: link => screen.selection.select(link, ROW_OPEN, leg.id)},
				{current: Option.contains(screen.defaultId, leg.id)}
			).children(card.route),
			Meta(h, leg.number)
		),
		Cell(h, TIME).children(
			Text(h, {text: `${leg.departs}–${leg.arrives}`, tone: timeTone ?? (moved ? 'warning' : undefined)})
		),
		Cell(h, GATE).children(
			...Option.toArray(
				Option.map(leg.gate, gate =>
					Text(h, {text: `${gate.label} ${gate.value}`, tone: gate.changed ? 'warning' : undefined})
				)
			)
		),
		// The leg's own state first, such as Cancelled or Diverted, as the iPhone's row puts it; a tight change only when the leg has none.
		Cell(h, STATUS).children(
			String.isNonEmpty(leg.state.text)
				? stateChip(h, leg.state)
				: Option.isSome(card.warning) && Chip(h, {label: TIGHT_CHANGE, tone: 'warning'})
		)
	)
}

// Upcoming and past trips, each counted by its legs.
export function tripFilters(h: WebHost, flights: Itinerary, screen: TripsScreen) {
	if (Array.isReadonlyArrayEmpty(flights.past)) return undefined
	return Segmented(h, 'Trips').children(
		Array.map([false, true], past => {
			const button = SegmentButton(h, {
				count: Number.sumAll(Array.map(past ? flights.past : flights.upcoming, day => day.legs.length)),
				current: screen.pastOpen === past,
				label: past ? 'Past' : 'Upcoming'
			}).key(past ? 'past' : 'upcoming')
			return screen.pastOpen === past ? button : screen.togglePast(button, 'click')
		})
	)
}

// What the list says with no leg to show: no trips saved at all, or none coming.
export function noTrips(h: WebHost, flights: Pick<Itinerary, 'count'>) {
	return flights.count === 0
		? Empty(h, {...TRIPS_WORDS.noTrips, symbol: 'ticket'})
		: Empty(h, {symbol: 'ticket', title: noneOf('upcoming trips')})
}

// Every coming travel day's rail, each titled as the list titles its group, or the list's own line when nothing is coming.
export function upcomingDays(h: WebHost, flights: Itinerary) {
	return Array.match(flights.upcoming, {
		onEmpty: () => noTrips(h, flights),
		onNonEmpty: days => Array.map(days, day => dayBlock(h, day, {title: PLACE_WORDS.day(day)}))
	})
}

export function directory(h: WebHost, flights: Itinerary, screen: TripsScreen) {
	const days = screen.pastOpen && Array.isReadonlyArrayNonEmpty(flights.past) ? flights.past : flights.upcoming
	if (flights.count === 0 || Array.isReadonlyArrayEmpty(days)) return noTrips(h, flights)
	return Table(h, {
		columns: [ROUTE, TIME, GATE, STATUS],
		groups: Array.map(days, day =>
			TableGroup(h, {
				key: day.id,
				rows: Array.map(boardingOrder(day), leg => legRow(h, leg, screen)),
				title: PLACE_WORDS.day(day),
				trailing: day.duration
			})
		),
		key: screen.pastOpen ? 'past' : 'upcoming',
		label: 'Trips'
	})
}
