import {Array, Number, Option, Predicate, String, Struct} from 'effect'

import type {State} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import {Timeline, Stop} from '@deslop/components/web/chart'
import {Button, SegmentButton, Segmented} from '@deslop/components/web/controls'
import {Wrap} from '@deslop/components/web/detail'
import {Empty} from '@deslop/components/web/feedback'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Chip, Mark} from '@deslop/components/web/status'
import {Cell, Meta, RowTarget, Table, TableGroup, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'

import type {TripsScreen} from '#app'

import {boardingOrder, cardOf} from './screen.ts'

import {line} from '#flights/shared.ts'
import {TripsRoute, legRoute} from '#itinerary/contract.ts'
import type {Itinerary, Leg, LegState} from '#itinerary/screen.ts'

const ROUTE = {label: 'Route', width: 'minmax(0, 1fr)'} satisfies ColumnOptions
const TIME = {label: 'Time', width: '112px'} satisfies ColumnOptions
const GATE = {label: 'Gate', optional: true, width: '104px'} satisfies ColumnOptions
const STATUS = {label: 'Status', optional: true, width: '128px'} satisfies ColumnOptions

// Only a state with words is worth a chip: a coming leg on time stays unmarked.
export function stateChip(h: WebHost, state: LegState) {
	return String.isNonEmpty(state.text) && Chip(h, {label: state.text, tone: state.state})
}

// A changed value says so in words, since the rail's mark only shows that something moved.
function changed(text: string, options: {readonly moved: boolean}) {
	return options.moved ? `${text} · changed` : text
}

function mapLink(h: WebHost, name: string, href: string) {
	return h.strong.children(
		h.a
			.attrs({
				'aria-label': `Open ${name} in Apple Maps`,
				href,
				rel: 'noreferrer',
				target: '_blank',
				title: `${name} · Apple Maps`
			})
			.children(name)
	)
}

function stopTone(state: State, options: {readonly moved: boolean}) {
	if (state === 'error') return 'error'
	return options.moved ? 'warning' : undefined
}

// One leg down the rail: where it leaves with its gate and service, the stops it makes when opened, where it arrives, and the change to the next leg.
export function legStops(
	h: WebHost,
	leg: Leg,
	options: {readonly expandedStops?: boolean; readonly onToggleStops?: TripsScreen['toggleStops']} = {}
) {
	const stopsOpen = options.expandedStops === true
	const toggles = Array.isReadonlyArrayNonEmpty(leg.stops) && Predicate.isNotUndefined(options.onToggleStops)
	const service = Array.join(
		Array.getSomes([
			Option.some(changed(leg.number, {moved: leg.numberChanged})),
			Option.liftPredicate(leg.duration, String.isNonEmpty),
			Option.map(leg.carriage, value => `Coach ${value}`),
			Option.map(leg.seat, value => `Seat ${value}`),
			Option.map(leg.boarding, time => changed(`Boards ${time}`, {moved: leg.boardingChanged}))
		]),
		' · '
	)
	const departureMoved =
		leg.departsChanged || leg.numberChanged || leg.boardingChanged || Option.exists(leg.gate, Struct.get('changed'))
	return [
		Stop(h, {
			body: [
				mapLink(h, leg.from, leg.fromMapUrl),
				...Option.toArray(
					Option.map(leg.gate, gate => h.span.children(changed(`${gate.label} ${gate.value}`, {moved: gate.changed})))
				),
				leg.departsChanged && h.span.children('Departure time changed'),
				h.span.children(service),
				(String.isNonEmpty(leg.state.text) || toggles) &&
					Wrap(h).children(
						stateChip(h, leg.state),
						toggles &&
							options
								.onToggleStops(
									Button(h, {variant: 'ghost'}).attr('aria-expanded', stopsOpen ? 'true' : 'false'),
									'click',
									leg.id
								)
								.children(
									`${leg.stops.length} ${leg.stops.length === 1 ? 'stop' : 'stops'}`,
									Icon(h, 'chevron.down', 14)
								)
					)
			],
			key: `${leg.id}:from`,
			time: leg.departs,
			tone: stopTone(leg.state.state, {moved: departureMoved})
		}),
		...(stopsOpen
			? Array.map(leg.stops, stop =>
					Stop(h, {body: h.span.children(stop.name), key: `${leg.id}:${stop.id}`, minor: true, time: stop.time})
				)
			: []),
		Stop(h, {
			body: [
				mapLink(h, leg.to, leg.toMapUrl),
				leg.arrivesChanged && h.span.children('Arrival time changed'),
				...Option.toArray(Option.map(leg.arrivalPlatform, platform => h.span.children(`Platform ${platform}`)))
			],
			key: `${leg.id}:to`,
			time: leg.arrives,
			tone: stopTone(leg.state.state, {moved: leg.arrivesChanged})
		}),
		...Option.toArray(
			Option.map(leg.onward, change =>
				Stop(h, {
					body: h.span.children(
						line([Option.some(change.instruction), Option.liftPredicate(change.wait, String.isNonEmpty)])
					),
					key: `${leg.id}:change`,
					minor: true,
					time: '',
					tone: change.tight ? 'warning' : undefined
				})
			)
		)
	]
}

// A travel day's legs on one rail.
export function dayTimeline(
	h: WebHost,
	legs: readonly Leg[],
	options: {readonly expanded?: readonly string[]; readonly onToggleStops?: TripsScreen['toggleStops']} = {}
) {
	return Timeline(h, 'Timeline').children(
		Array.flatMap(legs, leg =>
			legStops(h, leg, {
				expandedStops: Array.contains(options.expanded ?? [], leg.id),
				...(Predicate.isNotUndefined(options.onToggleStops) && {onToggleStops: options.onToggleStops})
			})
		)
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
		Cell(h, STATUS).children(
			Option.match(card.warning, {
				onNone: () => stateChip(h, leg.state),
				onSome: () => Chip(h, {label: 'Tight change', tone: 'warning'})
			})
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

export function directory(h: WebHost, flights: Itinerary, screen: TripsScreen) {
	if (flights.count === 0) {
		return Empty(h, {cause: 'Share a booking email, PDF or Wallet pass to Trips.', symbol: 'ticket', title: 'No trips'})
	}
	const days = screen.pastOpen && Array.isReadonlyArrayNonEmpty(flights.past) ? flights.past : flights.upcoming
	if (Array.isReadonlyArrayEmpty(days)) return Empty(h, {symbol: 'ticket', title: 'No upcoming trips'})
	return Table(h, {
		columns: [ROUTE, TIME, GATE, STATUS],
		groups: Array.map(days, day =>
			TableGroup(h, {
				key: day.id,
				rows: Array.map(boardingOrder(day), leg => legRow(h, leg, screen)),
				title: `${day.title} · ${day.destination}`,
				trailing: day.duration
			})
		),
		key: screen.pastOpen ? 'past' : 'upcoming',
		label: 'Trips'
	})
}
