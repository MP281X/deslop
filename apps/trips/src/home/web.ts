import {Array, Option, Struct} from 'effect'

import {countOf} from '@deslop/components/format'
import {colors} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Row, stateMark} from '@deslop/components/web/row'
import {list, section} from '@deslop/components/web/split'

import type {TripsScreen} from '#app'

import {line} from '#flights/shared.ts'
import {TripsRoute, flightRoute} from '#itinerary/contract.ts'
import type {Itinerary, Leg, LegState} from '#itinerary/screen.ts'

export function legStatus(h: WebHost, state: LegState) {
	return Row.Status(h, {tone: state.state}).children(
		state.state === 'inactive' ? Icon(h, 'clock', 14) : stateMark(h, state.state),
		h.span.children(state.text)
	)
}

// A leg keeps both ends visible when its intermediate stops are folded away.
function journeyLeg(h: WebHost, leg: Leg, screen: Option.Option<TripsScreen>) {
	const current = Option.exists(screen, found => Option.contains(found.defaultId, leg.id))
	const stops = Array.isReadonlyArrayNonEmpty(leg.stops)
	const departure = [
		h.time.children(leg.departs),
		h.i,
		h.b.children(leg.from),
		h.span.class('trips-number').children(Icon(h, leg.symbol, 14), leg.number)
	]
	const showState = leg.state.state !== 'inactive' || Option.isSome(leg.post)
	const post = Option.filter(
		leg.post,
		() => !leg.changed && leg.state.state !== 'inactive' && leg.state.state !== 'error'
	)
	const arrival = [
		h.time.children(leg.arrives),
		h.i,
		h.b.children(leg.to),
		Option.isSome(screen) && Icon(h, 'chevron.right', 12)
	]
	const target = Option.map(
		screen,
		found =>
			({
				current,
				label: leg.label,
				target: {
					href: TripsRoute.print(flightRoute(leg.id)),
					open: link => found.selection.select(link, ROW_OPEN, leg.id)
				}
			}) satisfies Parameters<typeof Row.Content<never>>[1]
	)
	return Row.Root(h, {key: leg.id})
		.class('trips-leg')
		.attr('data-state', leg.state.state)
		.children(
			stops &&
				h.details.attr('open', current ? '' : undefined).children(
					h.summary.class('trips-point').children(...departure, Row.Disclosure(h)),
					Array.map(leg.stops, stop =>
						h.div
							.key(stop.id)
							.class('trips-point trips-stop')
							.children(h.time.children(stop.time), h.i, h.span.children(stop.name))
					)
				),
			Row.Content(h, Option.getOrUndefined(target)).children(
				!stops && h.span.class('trips-point').children(...departure),
				showState &&
					h.span
						.class('trips-point trips-state')
						.children(h.i, legStatus(h, {state: leg.state.state, text: line([Option.some(leg.state.text), post])})),
				h.span.class('trips-point trips-arrival').children(...arrival)
			),
			...Option.toArray(
				Option.map(leg.onward, change =>
					h.div
						.class('trips-point trips-change')
						.style(change.tight ? {color: colors.warning} : {})
						.children(
							h.time.children(change.wait),
							h.i,
							h.span.children(change.tight ? stateMark(h, 'warning') : '⇄', ' ', change.instruction)
						)
				)
			)
		)
}

function daySection(h: WebHost, day: Itinerary['sections'][number], screen: Option.Option<TripsScreen>) {
	const trains = Array.every(day.legs, leg => leg.mode === 'train')
	return section(
		h,
		day.key,
		day.title,
		Array.map(day.legs, leg => journeyLeg(h, leg, screen)),
		{caption: trains ? countOf(day.legs.length, 'train', 'trains') : day.duration}
	)
}

export function directory(h: WebHost, flights: Itinerary, screen: TripsScreen) {
	return list(h, {
		key: 'home',
		rows: [
			flights.coming === 0 && h.p.class('trips-quiet').children('No upcoming trips'),
			...Array.map(flights.sections, day => daySection(h, day, Option.some(screen)))
		]
	})
}

// Full days are available only when the person asks for them inside the MCP App.
export function itineraryReply(h: WebHost, flights: Itinerary) {
	const days = Array.filter(flights.sections, Struct.get('coming'))
	if (Array.isReadonlyArrayEmpty(days)) return h.p.class('trips-quiet').children('No upcoming trips')
	return Array.map(days, day => daySection(h, day, Option.none()))
}
