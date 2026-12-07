import {Array, Function, HashSet, Option, pipe} from 'effect'

import type {Html} from 'effect/ui/html'

import {ROW_OPEN} from '@deslop/components/web/menu'
import type {RowLink} from '@deslop/components/web/menu'
import {list, row, section} from '@deslop/components/web/split'
import type {RowMark} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import type {TripsScreen} from '#app'

import {TripsRoute, flightRoute} from '#itinerary/contract.ts'
import type {FlightRow, Itinerary} from '#itinerary/screen.ts'
import type {ProblemStatus} from '#itinerary/shared.ts'

const ERROR = 'var(--design-error)'
const WARNING = 'var(--design-warning)'

// The tile of a leg or a place: its glyph in the quiet colour.
export function tile(h: Html.H<never>, symbol: string) {
	return LogoTile(h, {symbol, tint: 'var(--design-secondary)'})
}

// A leg's colour, only when something is wrong with it.
export function stateColor(status: Option.Option<ProblemStatus>) {
	return Option.match(status, {onNone: Function.constUndefined, onSome: found => (found === 'error' ? ERROR : WARNING)})
}

// A leg as a quiet row: where it goes, when it leaves, and colour only when something is wrong with it. It leads to its flight, and is chosen where the route opened it, shown where it is only the default beside the list.
function legRow(h: Html.H<never>, screen: TripsScreen, flight: FlightRow) {
	const mark: RowMark = Option.isSome(screen.selection.id) ? 'chosen' : 'shown'
	return Option.map(Option.all({leg: flight.leg, target: flight.target}), found =>
		row(h, {
			active: Option.contains(screen.defaultId, found.target) ? mark : undefined,
			color: stateColor(Option.map(flight.item.problem, problem => problem.status)),
			id: flight.item.id,
			link: {
				href: TripsRoute.print(flightRoute(found.target)),
				open: (link: ReturnType<typeof RowLink<never>>) => screen.selection.select(link, ROW_OPEN, found.target)
			},
			mark: tile(h, found.leg.symbol),
			name: found.leg.name,
			value: found.leg.clock
		})
	)
}

// The trips list: what needs him first, then each day's legs and the past ones.
export function directory(h: Html.H<never>, screen: TripsScreen, flights: Itinerary) {
	const needs = pipe(
		flights.directory,
		Array.flatMap(group => group.rows),
		Array.filter(flight => !flight.muted && Option.isSome(flight.item.problem))
	)
	const asked = HashSet.fromIterable(Array.map(needs, flight => flight.item.id))
	const answer = [
		// The way to the airport: its time and how long is left.
		...Option.toArray(
			Option.map(flights.airport, found =>
				row(h, {
					id: found.item.id,
					mark: tile(h, 'location'),
					name: found.item.title,
					value: pipe(
						[
							Option.getOrElse(found.item.trailing, Function.constant('')),
							...Option.toArray(Option.map(flights.hero, hero => hero.right))
						],
						Array.filter(text => text !== ''),
						Array.join(' · ')
					)
				})
			)
		),
		...Array.getSomes(Array.map(needs, flight => legRow(h, screen, flight)))
	]
	const days = Array.flatMap(flights.directory, (group, index) => {
		const rows = Array.getSomes(
			pipe(
				group.rows,
				Array.filter(flight => !HashSet.has(asked, flight.item.id)),
				Array.map(flight => legRow(h, screen, flight))
			)
		)
		// A saved board says so on its first heading.
		const title = screen.local && index === 0 ? `Not current · ${group.name}` : group.name
		return Array.isReadonlyArrayNonEmpty(rows) ? [section(h, group.name, title, rows)] : []
	})
	return list(h, {
		key: 'home',
		rows: [Array.isReadonlyArrayNonEmpty(answer) && section(h, 'answer', '', answer), ...days]
	})
}
