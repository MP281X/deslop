import {Array, Function, Option} from 'effect'

import {deleteItem} from '@deslop/components/components'
import type {ToolbarMenuItemOptions} from '@deslop/components/model'
import {swipeRow} from '@deslop/components/native/commands'
import {Modifier} from '@deslop/components/native/modifiers'
import {fact, list, row, section} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import {shownItem} from '@deslop/components/panes'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {TripsScreen} from '#app'

import type {Itinerary, Leg} from '#itinerary/screen.ts'
import type {ProblemStatus} from '#itinerary/shared.ts'
import {Dialog} from '#workspace/screen.ts'

// A leg's colour, only when something is wrong with it.
export function stateColor(scheme: Scheme, status: Option.Option<ProblemStatus>) {
	return Option.match(status, {
		onNone: Function.constUndefined,
		onSome: found => (found === 'error' ? palettes[scheme].error : palettes[scheme].warning)
	})
}

// The way a leg travels as a bare glyph in the width every row's mark takes, in the leg's colour when something is wrong with it.
function modeMark(scheme: Scheme, leg: Leg) {
	return system
		.Image<never>()
		.prop('systemName', leg.symbol)
		.prop('size', 17)
		.prop('color', stateColor(scheme, leg.status) ?? palettes[scheme].secondary)
		.prop('modifiers', [Modifier.cases.frame.make({height: Option.some(30), width: Option.some(30)})])
}

// What a swipe or a long press on a leg offers: its ticket first while the leg is ahead, so a full swipe opens it, then Delete while the board takes writes.
function legActions(screen: TripsScreen, leg: Leg) {
	return [
		...Option.toArray(
			Option.map(
				leg.ticket,
				ticket => ({id: `ticket:${ticket}`, label: 'Ticket', symbol: 'ticket'}) satisfies ToolbarMenuItemOptions
			)
		),
		// The saved board, or the live one kept through an outage, takes no writes.
		...(screen.local || screen.stale ? [] : [deleteItem(leg.id, {disabled: false})])
	]
}

// The trips list: each day's legs, then the past ones, each a quiet row: where it goes, when it leaves and arrives with its number and the one fact worth a glance, and colour only when something is wrong with it. A swipe opens a leg's ticket or deletes it.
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
				Array.flatMap(part.legs, leg => {
					const ask = Option.filter(asked, dialog => dialog.id === leg.id)
					const pending = Option.exists(ask, dialog => dialog.pending)
					return [
						...Option.toArray(
							Option.map(leg.transfer, text => fact<never>(system, {id: `transfer:${leg.id}`, name: text, wrap: true}))
						),
						swipeRow(system, {
							actions: legActions(screen, leg),
							choose: screen.legAction,
							confirmation: {
								action: 'Delete',
								asked: Option.exists(ask, dialog => !dialog.pending),
								confirm: (el, event) => screen.confirm(el, event, leg.id),
								dismiss: screen.dismiss,
								title: `Delete ${Option.match(ask, {onNone: () => leg.name, onSome: dialog => dialog.name})}?`
							},
							content: row<never>(system, {
								color: stateColor(scheme, leg.status),
								id: leg.id,
								mark: modeMark(scheme, leg),
								name: leg.name,
								pending,
								subtitle: leg.subtitle,
								wrap: true
							}),
							id: leg.id,
							pending,
							tint: palettes[scheme].accent.trips
						})
					]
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
