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
	return LogoTile(h, {symbol, tint: 'var(--design-secondary)'})
}

// A leg's colour, only when something is wrong with it.
export function stateColor(status: Option.Option<ProblemStatus>) {
	return Option.match(status, {onNone: Function.constUndefined, onSome: found => (found === 'error' ? ERROR : WARNING)})
}

// A leg as a quiet row: where it goes, its train or flight number, when it leaves, and colour only when something is wrong with it. It leads to its flight, and is chosen where the route opened it, shown where it is only the default beside the list.
function legRow(h: WebHost, screen: TripsScreen, leg: Leg) {
	const mark: RowMark = Option.isSome(screen.selection.id) ? 'chosen' : 'shown'
	return row(h, {
		active: Option.contains(screen.defaultId, leg.id) ? mark : undefined,
		color: stateColor(leg.status),
		id: leg.id,
		link: {
			href: TripsRoute.print(flightRoute(leg.id)),
			open: (link: ReturnType<typeof RowLink<never>>) => screen.selection.select(link, ROW_OPEN, leg.id)
		},
		mark: tile(h, leg.symbol),
		name: leg.name,
		subtitle: leg.number,
		value: leg.clock
	})
}

// The trips list: what needs him first, then each day's legs and the past ones.
export function directory(h: WebHost, screen: TripsScreen, flights: Itinerary) {
	return list(h, {
		key: 'home',
		rows: Array.map(flights.sections, part =>
			section(
				h,
				part.key,
				part.title,
				Array.map(part.legs, leg => legRow(h, screen, leg))
			)
		)
	})
}
