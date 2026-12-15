import {Array, Option, Predicate, String, Struct} from 'effect'

import type {View} from 'effect/ui'

import {Figure} from '@deslop/components/format'
import {colors, stateTone} from '@deslop/components/tokens'
import type {State} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Row, meter, quantity, stateMark} from '@deslop/components/web/row'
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
	return LogoTile(h, {symbol: leg.symbol, ...(loud(leg.state.state) ? {tint: colors[stateTone(leg.state.state)]} : {})})
}

// A leg's state: the system's mark in its colour, or a clock in grey while the leg is only scheduled.
export function legStatus(h: WebHost, state: LegState, text: View.Input<never> = state.text) {
	return Row.Status(h, {tone: stateTone(state.state)}).children(
		state.state === 'inactive' ? Icon(h, 'clock', 14) : stateMark(h, state.state),
		h.span.children(text)
	)
}

// The day on its own clock: one bar per leg, the gaps between them its changes, each filled in its state's colour as it passes.
function journeyStrip(h: WebHost, day: Day) {
	return h.div
		.key(`strip:${day.key}`)
		.class('trips-strip')
		.attr('aria-hidden', 'true')
		.children(
			Array.map(day.legs, leg =>
				h.span
					.key(leg.id)
					.style({'--start': `${leg.strip.start * 100}%`, '--width': `${leg.strip.width * 100}%`})
					.children(meter(h, leg.strip.done, {tone: stateTone(leg.state.state)}))
			)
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

// The list: a line when nothing is ahead, then every travel day, the coming ones first.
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
			// A travel day: its date and route, its legs and time and its state, the day's strip, then each leg.
			...Array.map(flights.sections, day =>
				h.div
					.key(day.key)
					.class('split-section trips-day')
					.attr('data-slot', 'section')
					.children(
						h.h2
							.attr('data-slot', 'heading')
							.children(
								h.span.children(day.title),
								h.span.class('split-count').children(day.route),
								h.span
									.class('split-trailing')
									.children(
										h.span
											.class('trips-quiet')
											.children(h.span.class('trips-day-count').children(`${day.count} · `), day.duration),
										Row.State(h, day.state.state, day.state.text)
									)
							),
						journeyStrip(h, day),
						// One leg: its mark, its times, its stations over the line under them, and its time on board as a share of the day's longest.
						h.div.attr('role', 'list').children(
							Array.map(day.legs, leg =>
								Row.Root(h, {key: leg.id})
									.class('trips-leg')
									.children(
										Row.Content(h, {
											current: Option.contains(screen.defaultId, leg.id),
											target: {
												href: TripsRoute.print(flightRoute(leg.id)),
												open: link => screen.selection.select(link, ROW_OPEN, leg.id)
											}
										}).children(
											legTile(h, leg),
											legTimes(h, leg),
											Row.Labels(h).children(
												Row.Title(h, {text: leg.route, wrap: true}),
												// Under the route: the number, the leg's state where it says more than its bar, and the change to the next leg, in amber once it shrank. Each part keeps its words together and the line wraps between them, so a platform is never cut.
												Row.Line(h, {wrap: true}).children(
													Array.intersperse(
														Array.getSomes([
															Option.some(h.span.children(leg.number)),
															Option.liftPredicate(
																h.span.style({color: colors[stateTone(leg.state.state)]}).children(leg.state.text),
																() => loud(leg.state.state)
															),
															Option.map(leg.onward, change =>
																h.span.style(change.tight ? {color: colors.warning} : {}).children(change.text)
															)
														]),
														' · '
													)
												)
											),
											quantity(h, leg.share, Figure.make({prefix: '', slot: 'none', unit: '', value: leg.duration}), {
												stacked: true,
												tone: stateTone(leg.state.state)
											})
										)
									)
							)
						)
					)
			)
		]
	})
}

// The MCP reply: each coming travel day under its name and time, its strip with the time passed, then each leg with its state.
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
				journeyStrip(h, day),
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
