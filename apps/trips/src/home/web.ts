import {Array, Function, Option, Predicate, Struct, pipe} from 'effect'

import type {View} from 'effect/ui'

import type {SymbolName} from '@deslop/components/model'
import {colors} from '@deslop/components/styles'
import {Icon} from '@deslop/components/web'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {
	breaks,
	container,
	grid,
	inlineRow,
	muted,
	row,
	stack,
	visuallyHidden,
	wraps
} from '@deslop/components/web/styles'
import {LogoTile} from '@deslop/components/web/tile'

import type {TripsScreen} from '#app'

import type {FlightId} from '#flights/contract.ts'
import {TripsRoute, flightRoute} from '#itinerary/contract.ts'
import type {LegNotice, Itinerary, Leg, Next} from '#itinerary/screen.ts'
import type {ProblemStatus} from '#itinerary/shared.ts'

// The tile of a leg or a place: its glyph in the quiet colour.
export function tile(h: WebHost, symbol: SymbolName) {
	return LogoTile(h, {symbol, tint: colors.secondary})
}

// A leg's colour, only when something is wrong with it.
export function stateColor(status: Option.Option<ProblemStatus>) {
	return Option.match(status, {
		onNone: Function.constUndefined,
		onSome: found => (found === 'error' ? colors.error : colors.warning)
	})
}

// Keep real links on the web. The embedded itinerary has no screen and draws text instead.
function legLink(h: WebHost, screen: Option.Option<TripsScreen>, id: FlightId) {
	const active = Option.exists(
		screen,
		found => Option.isSome(found.selection.id) && Option.contains(found.defaultId, id)
	)
	const anchor = RowLink(
		h,
		Option.map(screen, () => TripsRoute.print(flightRoute(id)))
	).attr('aria-current', active ? 'true' : undefined)
	return Option.match(screen, {onNone: () => anchor, onSome: found => found.selection.select(anchor, ROW_OPEN, id)})
}

// A warning beside what it is about: its glyph and words in the colour of how bad it is.
function alert(h: WebHost, found: LegNotice, symbol: SymbolName = 'exclamationmark.triangle') {
	return h.span
		.class('trips-alert')
		.style({
			...inlineRow,
			...breaks,
			fontSize: '0.875rem',
			fontWeight: '590',
			gap: '4px',
			letterSpacing: '-0.01em',
			verticalAlign: 'middle'
		})
		.attr('data-tone', found.status)
		.children(Icon(h, symbol, 15), found.text)
}

function fact(
	h: WebHost,
	label: string,
	symbol: SymbolName,
	value: View.Input<never>,
	options: {changed?: boolean} = {}
) {
	return h.div
		.class('trips-fact')
		.attr('data-changed', options.changed === true ? '' : undefined)
		.children(h.dt.children(Icon(h, symbol, 16), label), h.dd.children(value))
}

// Keep the featured departure's actions when another leg opens beside it.
function nextActions(h: WebHost, screen: TripsScreen, next: Next) {
	const ticket = next.tickets[0]
	return h.div
		.class('trips-actions')
		.style({...wraps, gap: '10px', marginTop: '24px'})
		.children(
			!screen.local &&
				next.tickets.length === 1 &&
				Predicate.isNotUndefined(ticket) &&
				screen
					.openDocument(
						h.button.class('split-button trips-action').attr('type', 'button').disabled(screen.pending),
						'click',
						ticket
					)
					.children(Icon(h, 'ticket', 18), 'Open ticket'),
			!screen.local &&
				next.tickets.length > 1 &&
				legLink(h, Option.some(screen), next.id)
					.class('split-button trips-action')
					.children(Icon(h, 'ticket', 18), 'View tickets'),
			Option.getOrUndefined(
				Option.map(next.directions, href =>
					h.a
						.class('split-button trips-action')
						.attrs({href, rel: 'noreferrer', target: '_blank'})
						.children(Icon(h, 'location', 16), 'Directions')
				)
			)
		)
}

function nextCard(h: WebHost, next: Next, screen: Option.Option<TripsScreen>) {
	const facts = [
		...Option.toArray(Option.map(next.boarding, time => fact(h, 'Boarding', 'clock', time))),
		...Option.toArray(
			Option.map(next.post, post => {
				const changed = Option.isSome(post.was)
				return fact(
					h,
					changed ? `${post.label} changed` : post.label,
					'door.left.hand.open',
					[
						...Option.toArray(
							Option.map(post.was, was => h.s.children(h.span.style(visuallyHidden).children('was '), was))
						),
						changed && h.span.style(visuallyHidden).children(', now '),
						post.value
					],
					{changed}
				)
			})
		),
		...Option.toArray(
			Option.map(next.places, places =>
				fact(h, places.label, places.kind === 'seat' ? 'chair' : next.symbol, places.value)
			)
		)
	]
	return h.div
		.style(container)
		.key(next.id)
		.children(
			legLink(h, screen, next.id)
				.class('trips-next')
				.children(
					h.h2.children(next.when),
					h.p
						.class('trips-by')
						.style(wraps)
						.children(
							h.b.children(next.carrier),
							next.number,
							Option.isSome(screen) && h.span.children('Details', Icon(h, 'chevron.right', 12))
						),
					h.div
						.class('trips-route')
						.style(grid)
						.attr('data-mode', next.mode)
						.children(
							h.div
								.class('trips-end')
								.style({...stack, ...breaks, gap: '6px'})
								.children(
									h.strong.children(next.from),
									next.fromCity !== next.from && h.span.class('trips-city').children(next.fromCity),
									h.span
										.style({...row, ...wraps, fontSize: 'clamp(19px, 4cqw, 26px)', fontWeight: '550', gap: '6px'})
										.children(
											h.span.style(visuallyHidden).children('Departs '),
											next.departs,
											...Option.toArray(
												Option.map(next.delay, delay =>
													h.span
														.class('trips-alert')
														.style({
															...inlineRow,
															...breaks,
															fontSize: '0.875rem',
															fontWeight: '590',
															gap: '4px',
															letterSpacing: '-0.01em',
															verticalAlign: 'middle'
														})
														.attr('data-tone', 'warning')
														.children(Icon(h, 'clock', 15), delay)
												)
											)
										)
								),
							h.span
								.class('trips-track')
								.style({alignContent: 'start', justifyItems: 'center'})
								.attr('aria-hidden', 'true')
								.children(Icon(h, next.symbol, 26)),
							h.div
								.class('trips-end')
								.style({...stack, ...breaks, gap: '6px'})
								.children(
									h.strong.children(next.to),
									next.toCity !== next.to && h.span.class('trips-city').children(next.toCity),
									h.span
										.style({...row, ...wraps, fontSize: 'clamp(19px, 4cqw, 26px)', fontWeight: '550', gap: '6px'})
										.children(h.span.style(visuallyHidden).children('Arrives '), next.arrives)
								)
						),
					...Option.toArray(Option.map(next.issue, found => h.p.style({margin: '12px 0 0'}).children(alert(h, found)))),
					Array.isReadonlyArrayNonEmpty(facts) &&
						h.dl
							.style({
								...wraps,
								borderTop: '1px solid var(--lyra-border)',
								display: 'flex',
								gap: '16px',
								justifyContent: 'space-between',
								margin: '24px 0 0',
								paddingTop: '18px'
							})
							.children(facts)
				),
			Option.getOrUndefined(Option.map(screen, found => nextActions(h, found, next)))
		)
}

// The change before a leg, in the warning colour when it shrank.
function transferLine(h: WebHost, id: string, transfer: NonNullable<Option.Option.Value<Leg['transfer']>>) {
	return h.p
		.key(`transfer:${id}`)
		.class('trips-transfer')
		.style({...row, fontSize: '0.8125rem', fontWeight: '590', gap: '7px', margin: '14px 0 6px'})
		.attr('data-tight', transfer.tight ? '' : undefined)
		.children(Icon(h, transfer.tight ? 'exclamationmark.triangle' : 'clock', 15), transfer.text)
}

// Keep transfers attached to their leg, including a tight connection before the featured departure.
export function directory(h: WebHost, flights: Itinerary, options: {screen?: TripsScreen} = {}) {
	const screen = Option.fromUndefinedOr(options.screen)
	const next = flights.next
	const days = Array.flatMap(flights.sections, part => {
		const legs = Array.filter(part.legs, leg => !Option.exists(next, found => found.id === leg.id))
		if (Array.isReadonlyArrayEmpty(legs)) return []
		return [
			h.section
				.key(part.key)
				.class('trips-day')
				.children(
					h.h2.children(part.title),
					Array.flatMap(legs, leg => [
						...Option.toArray(Option.map(leg.transfer, transfer => transferLine(h, leg.id, transfer))),
						legLink(h, screen, leg.id)
							.key(leg.id)
							.class('trips-leg')
							.style({borderRadius: '6px', minHeight: '66px', paddingBlock: '8px'})
							.attrs({'data-status': Option.getOrUndefined(leg.status)})
							.children(
								h.span
									.class('trips-clock')
									.style({fontWeight: '560', whiteSpace: 'nowrap'})
									.children(h.span.style(visuallyHidden).children('Departs '), leg.departs),
								h.span
									.class('trips-mode')
									.style({display: 'flex'})
									.children(Icon(h, leg.symbol, 18)),
								h.span
									.style({...stack, alignItems: 'start', gap: '4px', minWidth: '0'})
									.children(
										h.span.class('trips-name').style({fontWeight: '560'}).children(leg.name),
										h.span
											.style({...muted, fontSize: '0.8125rem', fontWeight: '450', letterSpacing: '-0.01em'})
											.children(leg.detail),
										...Option.toArray(Option.map(leg.issue, found => alert(h, found)))
									),
								h.span
									.class('trips-clock')
									.style({fontWeight: '560', whiteSpace: 'nowrap'})
									.children(h.span.style(visuallyHidden).children('Arrives '), leg.arrives)
							)
					])
				)
		]
	})
	return h.div
		.key('home')
		.class('trips-board')
		.style({...grid, paddingBlock: '14px 36px'})
		.children(
			Option.getOrUndefined(
				Option.map(next, found => {
					const connection = pipe(
						flights.sections,
						Array.flatMap(Struct.get('legs')),
						Array.findFirst(leg => leg.id === found.id),
						Option.flatMap(Struct.get('transfer'))
					)
					return h.div
						.class('trips-feature')
						.children(
							...Option.toArray(Option.map(connection, transfer => transferLine(h, found.id, transfer))),
							nextCard(h, found, screen)
						)
				})
			),
			Array.isReadonlyArrayNonEmpty(days) && h.div.class('trips-days').children(days)
		)
}
