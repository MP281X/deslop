import {Array, Option, Predicate, String} from 'effect'

import {colors, webPalettes} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import {readNotice} from '@deslop/components/web/controls'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Row, stateMark} from '@deslop/components/web/row'
import {list} from '@deslop/components/web/split'

import type {TripsScreen} from '#app'

import {boardingOrder, cardOf} from './screen.ts'

import {TripsRoute, legRoute} from '#itinerary/contract.ts'
import type {Itinerary, Leg, LegState, TripDay} from '#itinerary/screen.ts'

export function legStatus(h: WebHost, state: LegState) {
	return Row.Status(h, {tone: state.state}).children(
		state.state === 'inactive' ? Icon(h, 'clock', 14) : stateMark(h, state.state),
		h.span.children(state.text)
	)
}

function currentValue(h: WebHost, value: string, options: {readonly changed: boolean}) {
	if (!options.changed) return value
	return h.mark
		.class('trips-highlight')
		.style({color: webPalettes.light.ink})
		.children(h.span.class('trips-change-label').children('Changed to '), value)
}

function gatePill(h: WebHost, label: string, value: string, options: {readonly changed: boolean}) {
	return h.span
		.class('trips-gate')
		.children(Icon(h, 'door.left.hand.open', 14), h.span.children(label, ' ', currentValue(h, value, options)))
}

function mapLink(h: WebHost, name: string, href: string) {
	return h.a
		.class('trips-map')
		.attrs({
			'aria-label': `Open ${name} in Apple Maps`,
			href,
			rel: 'noreferrer',
			target: '_blank',
			title: `${name} · Apple Maps`
		})
		.children(name)
}

// One leg on the timeline: times and duration left, hollow-dot accent track, station links and the service, carriage and seat alongside.
export function timelineLeg(
	h: WebHost,
	leg: Leg,
	options: {
		readonly expandedStops?: boolean
		readonly onDelete?: TripsScreen['legAction']
		readonly onToggleStops?: TripsScreen['toggleStops']
	} = {}
) {
	const hasStops = Array.isReadonlyArrayNonEmpty(leg.stops)
	const stopsOpen = options.expandedStops === true

	return h.div
		.key(leg.id)
		.class('trips-leg-group')
		.attrs({'data-past': leg.past ? '' : undefined, 'data-state': leg.state.state})
		.children(
			h.div
				.class('trips-row trips-departure')
				.children(
					h.time.class('trips-time').children(currentValue(h, leg.departs, {changed: leg.departsChanged})),
					h.i.class('trips-rail').attr('aria-hidden', 'true'),
					h.span
						.class('trips-station')
						.children(
							mapLink(h, leg.from, leg.fromMapUrl),
							...Option.toArray(Option.map(leg.gate, gate => gatePill(h, gate.label, gate.value, gate)))
						)
				),
			h.div.class('trips-row trips-service').children(
				h.span.class('trips-duration').children(leg.duration),
				h.i.class('trips-rail').attr('aria-hidden', 'true'),
				h.div.class('trips-meta').children(
					h.span.class('trips-service-line').children(
						h.span.class('trips-service-number').children(currentValue(h, leg.number, {changed: leg.numberChanged})),
						...Option.toArray(
							Option.map(leg.carriage, value =>
								h.span
									.class('trips-chip')
									.attr('title', `Carriage ${value}`)
									.children(Icon(h, 'train.side.front.car', 14), value)
							)
						),
						...Option.toArray(
							Option.map(leg.seat, value =>
								h.span
									.class('trips-chip')
									.attr('title', `Seat ${value}`)
									.children(Icon(h, 'chair', 14), value)
							)
						),
						...Option.toArray(
							Option.map(leg.boarding, time =>
								h.span
									.class('trips-chip trips-quiet')
									.children(h.span.children('Boards ', currentValue(h, time, {changed: leg.boardingChanged})))
							)
						),
						hasStops &&
							Predicate.isNotUndefined(options.onToggleStops) &&
							options
								.onToggleStops(
									h.button
										.class('trips-stops-toggle')
										.attrs({'aria-expanded': stopsOpen ? 'true' : 'false', type: 'button'}),
									'click',
									leg.id
								)
								.children(`${leg.stops.length} ${leg.stops.length === 1 ? 'stop' : 'stops'}`, Row.Disclosure(h))
					),
					String.isNonEmpty(leg.state.text) && h.span.class('trips-leg-status').children(legStatus(h, leg.state))
				),
				Predicate.isNotUndefined(options.onDelete) &&
					options
						.onDelete(
							h.button
								.class('trips-delete')
								.attrs({'aria-label': `Delete ${leg.number}`, title: `Delete ${leg.number}`, type: 'button'}),
							'click',
							() => Option.some(leg.id)
						)
						.children(Icon(h, 'trash', 16))
			),
			hasStops &&
				stopsOpen &&
				Array.map(leg.stops, stop =>
					h.div
						.key(stop.id)
						.class('trips-row trips-stop')
						.children(
							h.time.class('trips-time').children(stop.time),
							h.i.class('trips-rail').attr('aria-hidden', 'true'),
							h.span.class('trips-stop-name').children(stop.name)
						)
				),
			h.div
				.class('trips-row trips-arrival')
				.children(
					h.time.class('trips-time').children(currentValue(h, leg.arrives, {changed: leg.arrivesChanged})),
					h.i.class('trips-rail').attr('aria-hidden', 'true'),
					h.span
						.class('trips-station')
						.children(
							mapLink(h, leg.to, leg.toMapUrl),
							...Option.toArray(
								Option.map(leg.arrivalPlatform, platform => gatePill(h, 'Platform', platform, {changed: false}))
							)
						)
				),
			...Option.toArray(
				Option.map(leg.onward, change =>
					h.div
						.class('trips-row trips-change')
						.style(change.tight ? {color: colors.warning} : {})
						.children(
							h.time.class('trips-duration').children(change.wait),
							h.i.class('trips-rail').attr('aria-hidden', 'true'),
							h.span
								.class('trips-change-text')
								.children(change.tight ? stateMark(h, 'warning') : '⇄', ' ', change.instruction)
						)
				)
			)
		)
}

function sidebarRow(h: WebHost, leg: Leg, screen: TripsScreen) {
	const card = cardOf(leg)
	return Row.Root(h, {key: leg.id})
		.class('trips-leg-card')
		.children(
			Row.Content(h, {
				current: Option.contains(screen.defaultId, leg.id),
				target: {
					href: TripsRoute.print(legRoute(leg.id)),
					open: link => screen.selection.select(link, ROW_OPEN, leg.id)
				}
			}).children(
				h.span
					.class('trips-route')
					.children(
						h.b.children(leg.fromShort),
						h.span.class('trips-direction').children(Icon(h, leg.symbol, 18)),
						h.b.children(leg.toShort)
					),
				h.span
					.class('trips-leg-times')
					.children(
						h.time.children(currentValue(h, leg.departs, {changed: leg.departsChanged})),
						h.time.children(currentValue(h, leg.arrives, {changed: leg.arrivesChanged}))
					),
				h.span.class('trips-leg-number').children(currentValue(h, leg.number, {changed: leg.numberChanged})),
				...Option.toArray(
					Option.map(leg.gate, gate =>
						h.span.class('trips-leg-gate').children(h.span.children(gate.label, ' '), currentValue(h, gate.value, gate))
					)
				),
				...Option.toArray(Option.map(card.seat, seat => h.span.class('trips-leg-seat').children(seat))),
				String.isNonEmpty(leg.state.text) && h.span.class('trips-leg-note').children(legStatus(h, leg.state)),
				...Option.toArray(
					Option.map(card.warning, change =>
						h.span.class('trips-leg-note').style({color: colors.warning}).children(change.instruction)
					)
				)
			)
		)
}

function dayGroup(h: WebHost, day: TripDay, screen: TripsScreen) {
	return h.section
		.key(day.id)
		.class('trips-day')
		.children(
			h.h2.children(day.title, ' · ', day.destination),
			Array.map(boardingOrder(day), leg => sidebarRow(h, leg, screen))
		)
}

export function directory(h: WebHost, flights: Itinerary, screen: TripsScreen) {
	if (flights.count === 0) {
		return list(h, {
			key: 'home',
			rows: [h.p.class('trips-quiet').children('Share a booking email, PDF or Wallet pass to Trips.')]
		})
	}
	return list(h, {
		key: 'home',
		rows: [
			...Array.map(flights.upcoming, day => dayGroup(h, day, screen)),
			Array.isReadonlyArrayNonEmpty(flights.past) &&
				h.div
					.key('past-group')
					.class('trips-past-group')
					.children(
						screen
							.togglePast(
								h.button
									.class('trips-past-toggle')
									.attrs({'aria-expanded': screen.pastOpen ? 'true' : 'false', type: 'button'}),
								'click'
							)
							.children(Icon(h, 'clock', 16), h.span.children('Past trips'), Row.Disclosure(h)),
						screen.pastOpen && Array.map(flights.past, day => dayGroup(h, day, screen))
					)
		]
	})
}

// Full days are available only when the person asks for them inside the MCP App.
export function itineraryReply(h: WebHost, flights: Itinerary) {
	if (Array.isReadonlyArrayEmpty(flights.upcoming)) {
		return h.p.class('trips-quiet').children('No upcoming trips')
	}
	return [
		...Option.toArray(Option.map(flights.notice, notice => readNotice(h, notice, 'trips'))),
		...Array.map(flights.upcoming, day =>
			h.div
				.key(day.id)
				.class('trips-mcp-day')
				.children(
					h.div
						.class('trips-mcp-day-head')
						.children(
							Icon(h, day.symbol, 14),
							h.b.children(day.title),
							h.span.class('trips-quiet').children(day.destination),
							String.isNonEmpty(day.duration) && h.span.class('trips-mcp-duration').children(day.duration)
						),
					h.div.class('trips-card').children(Array.map(day.legs, leg => timelineLeg(h, leg)))
				)
		)
	]
}
