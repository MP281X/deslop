import {Array, Function, Option} from 'effect'

import {ROW_OPEN} from '@deslop/components/web/menu'
import type {RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {list, row, section} from '@deslop/components/web/split'
import type {RowMark} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import type {TripsScreen} from '#app'

import {TripsRoute, flightRoute} from '#itinerary/contract.ts'
import type {Itinerary, Leg} from '#itinerary/screen.ts'
import type {ProblemStatus} from '#itinerary/shared.ts'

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

// A leg as a quiet row: where it goes, when it leaves and arrives with its number and the one fact worth a glance, and colour only when something is wrong with it. It leads to its flight, and is chosen where the route opened it, shown where it is only the default beside the list.
function legRow(h: WebHost, leg: Leg, options: {screen?: TripsScreen}) {
	const screen = options.screen
	const mark: RowMark = screen !== undefined && Option.isSome(screen.selection.id) ? 'chosen' : 'shown'
	return row(h, {
		active: screen !== undefined && Option.contains(screen.defaultId, leg.id) ? mark : undefined,
		color: stateColor(leg.status),
		id: leg.id,
		link:
			screen === undefined
				? undefined
				: {
						href: TripsRoute.print(flightRoute(leg.id)),
						open: (link: ReturnType<typeof RowLink<never>>) => screen.selection.select(link, ROW_OPEN, leg.id)
					},
		mark: tile(h, leg.symbol),
		name: leg.name,
		subtitle: leg.subtitle,
		wrap: true
	})
}

// The trips list: each day's legs, then the past ones.
export function directory(h: WebHost, flights: Itinerary, options: {screen?: TripsScreen} = {}) {
	return list(h, {
		key: 'home',
		rows: Array.map(flights.sections, part =>
			section(
				h,
				part.key,
				part.title,
				Array.flatMap(part.legs, leg => [
					...Option.toArray(
						Option.map(leg.transfer, text =>
							h.div
								.key(`transfer:${leg.id}`)
								.class('split-caption')
								.attr('role', 'listitem')
								.style({padding: '3px 14px 3px 48px'})
								.children(text)
						)
					),
					legRow(h, leg, options)
				])
			)
		)
	})
}
