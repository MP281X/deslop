import {Array, Function, Option, Predicate, String, Struct} from 'effect'

import type {View} from 'effect/ui'

import {colors} from '@deslop/components/tokens'
import type {State} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Row, stateMark} from '@deslop/components/web/row'
import {list, section} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import type {TripsScreen} from '#app'

import {TripsRoute, flightRoute} from '#itinerary/contract.ts'
import type {Itinerary, LegState} from '#itinerary/screen.ts'

type Day = Itinerary['sections'][number]
type DayLeg = Day['legs'][number]

// Arrived and waiting legs read quietly; the rest carry their state's colour.
function loud(state: State) {
	return state !== 'healthy' && state !== 'inactive'
}

// A leg's mark: its mode's glyph, in its state's colour when it is next, under way or wrong.
function legTile(h: WebHost, leg: DayLeg) {
	return LogoTile(h, {symbol: leg.symbol, ...(loud(leg.state.state) ? {tint: colors[leg.state.state]} : {})})
}

// A leg's state: the system's mark in its colour, or a clock in grey while the leg is only scheduled.
export function legStatus(h: WebHost, state: LegState, text: View.Input<never> = state.text) {
	return Row.Status(h, {tone: state.state}).children(
		state.state === 'inactive' ? Icon(h, 'clock', 14) : stateMark(h, state.state),
		h.span.children(text)
	)
}

// A leg's times: its departure, with the days it crossed since the day began, over its arrival; one line where the row is narrow.
function legTimes(h: WebHost, leg: DayLeg, options: {readonly number?: string} = {}) {
	return h.span
		.class('trips-times')
		.children(
			h.b.children(leg.departs),
			h.span.children(h.span.class('trips-dash').children(' – '), leg.arrives),
			Predicate.isNotUndefined(options.number) && h.span.class('trips-call-number').children(' · ', options.number)
		)
}

// A leg's end of the row: its departure, in its state's colour once late or failed, over its current gate or platform, amber once it moved, or why it will not go.
function legEnd(h: WebHost, leg: DayLeg) {
	const failed = leg.state.state === 'error'
	const tone = failed ? 'error' : 'warning'
	return h.span.class('trips-leg-end').children(
		h.b.style(failed || leg.late ? {color: colors[tone]} : {}).children(leg.departs),
		failed
			? h.span.style({color: colors.error}).children(leg.state.text)
			: Option.match(leg.gate, {
					onNone: Function.constUndefined,
					onSome: gate =>
						h.span
							.attr('data-changed', leg.changed ? '' : undefined)
							.style(leg.changed ? {color: colors.warning} : {})
							.children(gate)
				})
	)
}

// The list: a line when nothing is ahead, then every travel day under its date, the coming ones first. A leg says its number over its two ends, beside its departure over its gate.
export function directory(h: WebHost, flights: Itinerary, screen: TripsScreen) {
	return list(h, {
		key: 'home',
		rows: [
			flights.coming === 0 &&
				section(
					h,
					'empty',
					'',
					Row.Root(h, {key: 'empty'}).children(
						Row.Content(h).children(
							LogoTile(h, {symbol: 'clock'}),
							Row.Title(h, {text: 'No upcoming trips', tone: 'inactive'})
						)
					)
				),
			...Array.map(flights.sections, day =>
				section(
					h,
					day.key,
					day.title,
					Array.map(day.legs, leg =>
						Row.Root(h, {key: leg.id})
							.class('trips-leg')
							.children(
								Row.Content(h, {
									current: Option.contains(screen.defaultId, leg.id),
									label: leg.label,
									target: {
										href: TripsRoute.print(flightRoute(leg.id)),
										open: link => screen.selection.select(link, ROW_OPEN, leg.id)
									}
								}).children(
									legTile(h, leg),
									Row.Labels(h).children(Row.Title(h, {text: leg.number}), Row.Line(h).children(leg.ends)),
									legEnd(h, leg)
								)
							)
					)
				)
			)
		]
	})
}

// The MCP reply: each coming travel day under its name and time, then each leg with its state.
export function itineraryReply(h: WebHost, flights: Itinerary) {
	const days = Array.filter(flights.sections, Struct.get('coming'))
	if (Array.isReadonlyArrayEmpty(days)) return h.p.class('trips-reply-empty').children('No upcoming trips')
	return Array.map(days, day =>
		h.section
			.key(day.key)
			.class('trips-reply')
			.children(
				h.div
					.class('trips-reply-head')
					.children(
						LogoTile(h, {symbol: Array.headNonEmpty(day.legs).symbol}),
						h.span.children(h.b.children(day.title), ' ', h.span.class('trips-quiet').children(day.route)),
						h.span.class('trips-quiet').children(day.duration)
					),

				Array.map(day.legs, leg => {
					// Where the next leg is boarded, said beside its wait.
					const post = Option.filter(leg.post, () => leg.state.state === 'progress')
					return h.div
						.key(leg.id)
						.class('trips-call')
						.children(
							legTimes(h, leg, {number: leg.number}),
							h.span.class('trips-call-route').children(leg.route),
							h.span.class('trips-call-number trips-quiet').children(leg.number),
							// Its state, with where it is boarded once it is next.
							h.span.class('trips-call-state').children(
								// A phone's reply says Arrived without the time, which the times beside it already show.
								legStatus(h, leg.state, [
									leg.state.state === 'healthy' ? 'Arrived' : leg.state.text,
									leg.state.state === 'healthy' && h.span.class('trips-call-inline').children(` ${leg.arrives}`),
									...Option.toArray(
										Option.map(post, found =>
											h.span.class('trips-call-inline').children(` · ${String.toLowerCase(found)}`)
										)
									)
								]),
								...Option.toArray(
									Option.map(post, found => h.span.class('trips-call-post trips-quiet').children(found))
								)
							)
						)
				})
			)
	)
}
