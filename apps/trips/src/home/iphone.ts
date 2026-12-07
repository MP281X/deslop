import {Array, Function, HashSet, Option, pipe} from 'effect'

import {system} from '@deslop/components/native/grouped'
import {list, row, section} from '@deslop/components/native/pane'
import {LogoTile} from '@deslop/components/native/tile'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {TripsScreen} from '#app'

import type {FlightRow, Itinerary} from '#itinerary/screen.ts'

// A leg as a quiet row: where it goes, when it leaves, and colour only when something is wrong with it.
function legRow(scheme: Scheme, flight: FlightRow) {
	const palette = palettes[scheme]
	return Option.map(flight.leg, leg =>
		row<never>(system, {
			color: pipe(
				flight.item.problem,
				Option.map(problem => (problem.status === 'error' ? palette.error : palette.warning)),
				Option.getOrUndefined
			),
			id: flight.item.id,
			mark: LogoTile<never>(system, {scheme, symbol: leg.symbol, tint: palette.secondary}),
			name: leg.name,
			value: leg.clock
		})
	)
}

// The trips list: what needs him first, then each day's legs and the past ones.
export function home(screen: TripsScreen, scheme: Scheme, flights: Itinerary) {
	const palette = palettes[scheme]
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
				row<never>(system, {
					id: found.item.id,
					mark: LogoTile<never>(system, {scheme, symbol: 'location', tint: palette.secondary}),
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
		...Array.getSomes(Array.map(needs, flight => legRow(scheme, flight)))
	]
	const days = Array.flatMap(flights.directory, (group, index) => {
		const rows = Array.getSomes(
			pipe(
				group.rows,
				Array.filter(flight => !HashSet.has(asked, flight.item.id)),
				Array.map(flight => legRow(scheme, flight))
			)
		)
		// A saved board says so on its first heading.
		const title = screen.local && index === 0 ? `Not current · ${group.name}` : group.name
		return Array.isReadonlyArrayNonEmpty(rows) ? [section<never>(system, group.name, title, rows)] : []
	})
	return list<never>(system, {
		key: 'home',
		rows: [Array.isReadonlyArrayNonEmpty(answer) && section<never>(system, 'answer', '', answer), ...days],
		selection: {id: screen.selection.id, select: screen.chosen}
	})
}
