import {Array, Function, Option} from 'effect'

import {deleteItem} from '@deslop/components/components'
import {swipeRow} from '@deslop/components/native/commands'
import {list, row, section} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import {LogoTile} from '@deslop/components/native/tile'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {TripsScreen} from '#app'

import type {Itinerary} from '#itinerary/screen.ts'
import type {ProblemStatus} from '#itinerary/shared.ts'

// A leg's colour, only when something is wrong with it.
export function stateColor(scheme: Scheme, status: Option.Option<ProblemStatus>) {
	return Option.match(status, {
		onNone: Function.constUndefined,
		onSome: found => (found === 'error' ? palettes[scheme].error : palettes[scheme].warning)
	})
}

// The trips list: what needs him first, then each day's legs and the past ones, each a quiet row: where it goes, its train or flight number, when it leaves, and colour only when something is wrong with it. A swipe deletes a leg.
export function home(screen: TripsScreen, scheme: Scheme, flights: Itinerary) {
	return list<never>(system, {
		key: 'home',
		rows: Array.map(flights.sections, part =>
			section<never>(
				system,
				part.key,
				part.title,
				Array.map(part.legs, leg =>
					swipeRow(
						system,
						leg.id,
						row<never>(system, {
							color: stateColor(scheme, leg.status),
							id: leg.id,
							mark: LogoTile<never>(system, {scheme, symbol: leg.symbol, tint: palettes[scheme].secondary}),
							name: leg.name,
							subtitle: leg.number,
							value: leg.clock
						}),
						// The saved board takes no writes.
						screen.local ? [] : [deleteItem(leg.id, {disabled: screen.pending})],
						screen.requestDelete
					)
				)
			)
		),
		selection: {id: screen.selection.id, select: screen.chosen}
	})
}
