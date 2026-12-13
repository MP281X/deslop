import {Array, Function, Option, pipe} from 'effect'

import type {View} from 'effect/ui'

import type {SymbolName} from '@deslop/components/model'
import {Icon} from '@deslop/components/web'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {LogoTile} from '@deslop/components/web/tile'

import type {TripsScreen} from '#app'

import type {FlightId, Mode} from '#flights/contract.ts'
import {TripsRoute, flightRoute} from '#itinerary/contract.ts'
import type {LegNotice, Itinerary, Leg, Next} from '#itinerary/screen.ts'
import type {ProblemStatus} from '#itinerary/shared.ts'

const MODE_ICONS = {bus: 'bus', flight: 'airplane', train: 'tram'} satisfies Record<Mode, SymbolName>

const ERROR = 'var(--design-error)'
const WARNING = 'var(--design-warning)'

// The tile of a leg or a place: its glyph in the quiet colour.
export function tile(h: WebHost, symbol: string) {
	if (symbol === 'bus') {
		return h.span
			.class('design-tile')
			.attrs({'aria-hidden': 'true'})
			.style({'--tile-tint': 'var(--design-secondary)'})
			.children(
				h
					.el('svg')
					.attrs({
						fill: 'none',
						stroke: 'currentColor',
						'stroke-linecap': 'round',
						'stroke-linejoin': 'round',
						'stroke-width': '1.2',
						viewBox: '0 0 16 16'
					})
					.children(
						h
							.el('path')
							.attr(
								'd',
								'M3 11V4Q3 2 5 2H11Q13 2 13 4V11Q13 12 12 12H4Q3 12 3 11Z M3 4H13M3 8H13M5 10h.5M10.5 10h.5M4 12V14H5V12M11 12V14H12V12M1.5 5V7M14.5 5V7'
							)
					)
			)
	}
	return LogoTile(h, {symbol, tint: 'var(--design-secondary)'})
}

// A leg's colour, only when something is wrong with it.
export function stateColor(status: Option.Option<ProblemStatus>) {
	return Option.match(status, {onNone: Function.constUndefined, onSome: found => (found === 'error' ? ERROR : WARNING)})
}

// A real link to the leg's flight that a plain click opens in place, marked chosen where the route opened it and shown where it is only the default beside the list. The MCP view draws it without a screen, as text.
function legLink(h: WebHost, screen: Option.Option<TripsScreen>, id: FlightId) {
	const active = pipe(
		screen,
		Option.filter(found => Option.contains(found.defaultId, id)),
		Option.map(found => (Option.isSome(found.selection.id) ? ('chosen' as const) : ('shown' as const)))
	)
	const anchor = RowLink(
		h,
		Option.map(screen, () => TripsRoute.print(flightRoute(id)))
	).attrs({
		'aria-current': Option.contains(active, 'chosen') ? 'true' : undefined,
		'data-active': Option.getOrUndefined(active)
	})
	return Option.match(screen, {onNone: () => anchor, onSome: found => found.selection.select(anchor, ROW_OPEN, id)})
}

// A warning beside what it is about: its glyph and words in the colour of how bad it is.
function alert(h: WebHost, found: LegNotice, symbol: SymbolName = 'exclamationmark.triangle') {
	return h.span
		.class('trips-alert')
		.attr('data-tone', found.status)
		.children(Icon(h, symbol, 15), found.text)
}

// A fact of the next leg: its glyph, the word for screen readers, and its value.
function fact(
	h: WebHost,
	key: string,
	options: {label: string; shown?: string; symbol?: SymbolName},
	value: View.Input<never>
) {
	return h.div
		.key(key)
		.class('trips-fact')
		.children(
			h.dt.children(
				options.symbol === undefined ? undefined : Icon(h, options.symbol, 17),
				h.span
					.class(options.shown === undefined ? 'trips-hidden' : 'trips-fact-label')
					.children(options.shown ?? options.label)
			),
			h.dd.children(value)
		)
}

// The next leg told large: the day, number and carrier, the two ends with their times and any delay, a problem with it, then boarding, where it is boarded with the post it moved from, and where the travellers sit.
function nextCard(h: WebHost, next: Next, screen: Option.Option<TripsScreen>) {
	const changed = Option.exists(next.post, post => Option.isSome(post.was))
	const facts = [
		...Option.toArray(
			Option.map(next.boarding, time => fact(h, 'boarding', {label: 'Boarding', shown: 'Board'}, time))
		),
		...Option.toArray(
			Option.map(next.post, post =>
				fact(
					h,
					'post',
					{label: post.label, symbol: 'door.left.hand.open'},
					h.span.children(
						...Option.toArray(
							Option.map(post.was, was => h.s.children(h.span.class('trips-hidden').children('was '), was))
						),
						Option.isSome(post.was) ? h.span.class('trips-hidden').children(', now ') : undefined,
						post.value
					)
				).attr('data-changed', changed ? '' : undefined)
			)
		),
		...Option.toArray(
			Option.map(next.places, places =>
				fact(
					h,
					'places',
					{label: places.label, symbol: places.kind === 'seat' ? 'chair' : MODE_ICONS[next.mode]},
					places.value
				)
			)
		)
	]
	return legLink(h, screen, next.id)
		.key(`next:${next.id}`)
		.class('trips-next')
		.children(
			h.p
				.class('trips-by')
				.children(h.span.children(next.when), h.b.children(next.number), h.span.children(next.carrier)),
			h.div.class('trips-route').children(
				h.div.class('trips-end').children(
					h.strong.children(next.from),
					h.span.class('trips-time').children(
						h.span.class('trips-hidden').children('Departs '),
						next.departs,
						...Option.toArray(
							Option.map(next.delay, delay =>
								h.span
									.class('trips-alert')
									.attr('data-tone', 'warning')
									.children(Icon(h, 'clock', 15), h.span.class('trips-hidden').children('late '), delay)
							)
						)
					)
				),
				h.span
					.class('trips-track')
					.attr('aria-hidden', 'true')
					.children(Icon(h, MODE_ICONS[next.mode], 20)),
				h.div
					.class('trips-end')
					.children(
						h.strong.children(next.to),
						h.span.class('trips-time').children(h.span.class('trips-hidden').children('Arrives '), next.arrives)
					)
			),
			...Option.toArray(Option.map(next.issue, found => h.p.class('trips-issue').children(alert(h, found)))),
			Array.isReadonlyArrayNonEmpty(facts) &&
				h.dl
					.class('trips-facts')
					.attr('data-changed', changed ? '' : undefined)
					.children(facts)
		)
}

// The change before a leg, in the warning colour when it shrank.
function transferLine(h: WebHost, id: string, transfer: NonNullable<Option.Option.Value<Leg['transfer']>>) {
	return h.p
		.key(`transfer:${id}`)
		.class('trips-transfer')
		.attr('data-tight', transfer.tight ? '' : undefined)
		.children(Icon(h, transfer.tight ? 'exclamationmark.triangle' : 'clock', 15), transfer.text)
}

// A coming or past leg in one line: when it leaves, how it travels, where it goes with its number and post, any problem, and when it arrives.
function legRow(h: WebHost, leg: Leg, screen: Option.Option<TripsScreen>) {
	return legLink(h, screen, leg.id)
		.key(leg.id)
		.class('trips-leg')
		.attrs({'data-status': Option.getOrUndefined(leg.status), 'data-travelled': leg.travelled ? '' : undefined})
		.children(
			h.span.class('trips-clock').children(h.span.class('trips-hidden').children('Departs '), leg.departs),
			h.span.class('trips-mode').children(Icon(h, MODE_ICONS[leg.mode], 18)),
			h.span
				.class('trips-what')
				.children(
					h.span.class('trips-name').children(leg.name),
					h.span.class('trips-detail').children(leg.detail),
					...Option.toArray(Option.map(leg.issue, found => alert(h, found)))
				),
			h.span.class('trips-clock').children(h.span.class('trips-hidden').children('Arrives '), leg.arrives)
		)
}

// The trips list: the next leg large with the rest of its day under it, each change before its leg, then each later day's legs and the past ones in a line each.
export function directory(h: WebHost, flights: Itinerary, options: {screen?: TripsScreen} = {}) {
	const screen = Option.fromUndefinedOr(options.screen)
	return h.div
		.key('home')
		.class('trips-board')
		.children(
			Array.map(flights.sections, part => {
				const next = Option.filter(flights.next, found => Array.some(part.legs, leg => leg.id === found.id))
				return h.section
					.key(part.key)
					.class('trips-day')
					.attr('aria-label', part.title)
					.children(
						Option.isNone(next) && h.h2.children(part.title),
						Array.flatMap(part.legs, leg => [
							...Option.toArray(Option.map(leg.transfer, transfer => transferLine(h, leg.id, transfer))),
							pipe(
								next,
								Option.filter(found => found.id === leg.id),
								Option.match({onNone: () => legRow(h, leg, screen), onSome: found => nextCard(h, found, screen)})
							)
						])
					)
			})
		)
}
