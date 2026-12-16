import {Array, Option, Predicate, String, Struct} from 'effect'

import {colors, webPalettes} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import {Menu, readNotice} from '@deslop/components/web/controls'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Row, stateMark} from '@deslop/components/web/row'
import {list, rowList} from '@deslop/components/web/split'

import type {TripsScreen} from '#app'

import {ticketActions} from './screen.ts'

import {TripsRoute, dayRoute} from '#itinerary/contract.ts'
import type {Itinerary, Leg, LegState, TripDay, TripDocument} from '#itinerary/screen.ts'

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

function ticketButton(h: WebHost, day: TripDay, doc: TripDocument, screen: TripsScreen) {
	const busy = Option.contains(screen.openingDocument, doc.id) || Option.contains(screen.downloadingDocument, doc.id)
	const label = doc.saved
		? `Open ${doc.label} for ${day.title} ${day.destination} (saved offline)`
		: `${doc.label} unavailable offline`
	return screen
		.openDocument(
			h.button
				.key(`ticket:${doc.id}`)
				.class('trips-sidebar-ticket')
				.attrs({
					'aria-busy': busy ? 'true' : undefined,
					'aria-label': label,
					'data-saved': doc.saved ? '' : undefined,
					title: label,
					type: 'button'
				})
				.disabled(busy || !doc.saved),
			'click',
			doc.id
		)
		.children(Icon(h, doc.saved ? 'ticket' : 'arrow.down.circle', 16))
}

function ticketAction(h: WebHost, day: TripDay, screen: TripsScreen) {
	if (!Array.isReadonlyArrayNonEmpty(day.documents)) return false
	const first = Array.headNonEmpty(day.documents)
	if (day.documents.length === 1 && (first.saved || screen.local)) return ticketButton(h, day, first, screen)
	const menuId = `trips-tickets-${day.id}`
	const items = ticketActions(screen, day.documents)
	return h.div
		.key(`tickets:${day.id}`)
		.class('trips-sidebar-ticket-wrap')
		.children(
			h.button
				.class('trips-sidebar-ticket')
				.attrs({
					'aria-controls': menuId,
					'aria-label': `Tickets for ${day.title} ${day.destination}`,
					popovertarget: menuId,
					title: `Tickets for ${day.title} ${day.destination}`,
					type: 'button'
				})
				.children(Icon(h, Array.every(day.documents, Struct.get('saved')) ? 'ticket' : 'arrow.down.circle', 16)),
			Menu(h, {choose: screen.legAction, id: menuId, items, label: 'Tickets'}).attr('popover', 'auto')
		)
}

function sidebarRow(h: WebHost, day: TripDay, screen: TripsScreen) {
	const current = Option.contains(screen.defaultId, day.id)
	const iconTone = Option.map(day.badge, badge => colors[badge.state])
	return Row.Root(h, {key: day.id})
		.class('trips-sidebar-row')
		.attrs({
			'data-past': day.past ? '' : undefined,
			'data-state': Option.getOrUndefined(Option.map(day.badge, Struct.get('state')))
		})
		.children(
			Row.Content(h, {
				current,
				label: day.label,
				target: {
					href: TripsRoute.print(dayRoute(day.id)),
					open: link => screen.selection.select(link, ROW_OPEN, day.id)
				}
			}).children(
				Icon(h, day.symbol, 16, iconTone),
				h.span
					.class('trips-sidebar-text')
					.children(
						h.b.class('trips-sidebar-dest').children(day.destination),
						h.span.class('trips-sidebar-date').children(day.title)
					),
				...Option.toArray(
					Option.map(day.badge, badge =>
						h.span.class('trips-sidebar-badge').style({color: colors[badge.state]}).children(badge.text)
					)
				)
			),
			ticketAction(h, day, screen)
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
			Array.isReadonlyArrayNonEmpty(flights.upcoming) &&
				rowList(h)
					.key('upcoming')
					.class('trips-sidebar-group')
					.children(Array.map(flights.upcoming, day => sidebarRow(h, day, screen))),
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
						screen.pastOpen &&
							rowList(h)
								.key('past-list')
								.class('trips-sidebar-group trips-past-list')
								.children(Array.map(flights.past, day => sidebarRow(h, day, screen)))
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
