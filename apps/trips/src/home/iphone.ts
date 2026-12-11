import {Array, Function, Option} from 'effect'

import {deleteItem} from '@deslop/components/components'
import {swipeRow} from '@deslop/components/native/commands'
import {list, row, section} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import {LogoTile} from '@deslop/components/native/tile'
import {shownItem} from '@deslop/components/panes'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {TripsScreen} from '#app'

import type {Itinerary} from '#itinerary/screen.ts'
import type {ProblemStatus} from '#itinerary/shared.ts'
import {Dialog} from '#workspace/screen.ts'

// A leg's colour, only when something is wrong with it.
export function stateColor(scheme: Scheme, status: Option.Option<ProblemStatus>) {
	return Option.match(status, {
		onNone: Function.constUndefined,
		onSome: found => (found === 'error' ? palettes[scheme].error : palettes[scheme].warning)
	})
}

// The trips list: each day's legs, then the past ones, each a quiet row: where it goes, its train or flight number, when it leaves, and colour only when something is wrong with it. A swipe deletes a leg.
export function home(screen: TripsScreen, scheme: Scheme, flights: Itinerary, layout: {readonly beside: boolean}) {
	// The leg a delete asks about, from its own row, then waits on: it dims in place with a spinner until it goes.
	const asked = Option.filter(screen.dialog, Dialog.isAnyOf(['Delete']))
	return list<never>(system, {
		key: 'home',
		rows: Array.map(flights.sections, part =>
			section<never>(
				system,
				part.key,
				part.title,
				Array.map(part.legs, leg => {
					const ask = Option.filter(asked, dialog => dialog.id === leg.id)
					const pending = Option.exists(ask, dialog => dialog.pending)
					return swipeRow(system, {
						// The saved board takes no writes.
						actions: screen.local ? [] : [deleteItem(leg.id, {disabled: false})],
						choose: screen.requestDelete,
						confirmation: {
							action: 'Delete',
							asked: Option.exists(ask, dialog => !dialog.pending),
							confirm: screen.confirm,
							dismiss: screen.dismiss,
							title: `Delete ${Option.match(ask, {onNone: () => leg.number, onSome: dialog => dialog.name})}?`
						},
						content: row<never>(system, {
							color: stateColor(scheme, leg.status),
							id: leg.id,
							mark: LogoTile<never>(system, {scheme, symbol: leg.symbol, tint: palettes[scheme].secondary}),
							name: leg.name,
							pending,
							subtitle: leg.number,
							value: leg.clock
						}),
						id: leg.id,
						pending
					})
				})
			)
		),
		// Beside the open detail, the leg it shows is selected before any tap.
		selection: {
			id: shownItem<string>({beside: layout.beside, chosen: screen.selection.id, opensOn: screen.defaultId}),
			select: screen.chosen
		}
	})
}
