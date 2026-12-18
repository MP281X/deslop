import {Array, Option, String, Struct} from 'effect'

import {noneFor, noneOf} from '@deslop/components/format'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {list, row, section} from '@deslop/components/native/pane'
import type {ColumnLayout} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {shownItem} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'

import type {TripsScreen} from '#app'

import {boardingOrder, cardOf, changedTo, matchingDays} from './screen.ts'

import {shareSection} from '#capture/iphone.ts'
import {PLACE_WORDS} from '#flights/shared.ts'
import type {Itinerary, Leg, TripDay} from '#itinerary/screen.ts'
import {TIGHT_CHANGE} from '#itinerary/screen.ts'

const MODE_NAMES = {airplane: 'Flight', bus: 'Bus', 'train.side.front.car': 'Train'} as const satisfies Record<
	Leg['symbol'],
	string
>

// What a leg's row says in its chip: what went wrong or what is under way, else a gate that moved, else a tight change; a gate the chip does not name stays the row's value.
function legSignals(leg: Leg) {
	const gate = Option.map(leg.gate, found => ({...found, text: `${found.label} ${found.value}`}))
	const moved = Option.filter(gate, Struct.get('changed'))
	const state = Option.liftPredicate({label: leg.state.text, state: leg.state.state}, () =>
		String.isNonEmpty(leg.state.text)
	)
	return {
		// What moved, said to VoiceOver with the row's words.
		changes: Array.getSomes([
			Option.liftPredicate(changedTo(`${leg.departs}–${leg.arrives}`), () => leg.departsChanged || leg.arrivesChanged),
			Option.map(moved, found => `${found.label} ${changedTo(found.value)}`)
		]),
		chip: Option.firstSomeOf([
			state,
			Option.map(moved, found => ({label: found.text, state: 'warning' as const})),
			Option.map(cardOf(leg).warning, () => ({label: TIGHT_CHANGE, state: 'warning' as const}))
		]),
		value: Option.isSome(state) || Option.isNone(moved) ? Option.map(gate, Struct.get('text')) : Option.none()
	}
}

// One leg as a row: its route, its times with the service and seat under it in mono, and its gate trailing.
function legRow(leg: Leg, theme: Theme) {
	const card = cardOf(leg)
	const signals = legSignals(leg)
	const times = `${leg.departs}–${leg.arrives}`
	const detail = ` · ${Array.join([leg.number, ...Option.toArray(leg.seat)], ' · ')}`
	return row<never>(system, theme, {
		chip: Option.getOrUndefined(signals.chip),
		id: leg.id,
		// The seat is a bare code on screen, where the line has no room for its word, and named to VoiceOver.
		label: Array.join([card.route, times, leg.number, ...Option.toArray(card.seat), ...signals.changes], ', '),
		mark: system
			.Image<never>()
			.prop('systemName', leg.symbol)
			.prop('modifiers', [SECONDARY, Modifier.cases.accessibilityLabel.make({label: MODE_NAMES[leg.symbol]})]),
		name: card.route,
		subtitle: times,
		subtitleColor: leg.departsChanged || leg.arrivesChanged ? iphonePalettes[theme.scheme].warning : undefined,
		subtitleDetail: detail,
		subtitleMono: true,
		value: Option.getOrUndefined(signals.value)
	})
}

export function home(screen: TripsScreen, theme: Theme, flights: Itinerary, layout: ColumnLayout) {
	const searching = String.isNonEmpty(String.trim(screen.query))
	const shown = screen.pastOpen ? flights.past : flights.upcoming
	// A search looks through upcoming and past trips alike; otherwise the section menu's choice shows.
	const days = searching ? matchingDays([...flights.upcoming, ...flights.past], screen.query) : shown
	const nothing = noneOf(screen.pastOpen ? 'past trips' : 'upcoming trips')
	if (Array.isReadonlyArrayEmpty(days) && Array.isReadonlyArrayEmpty(screen.shares.answered)) {
		return unavailable<never>(system, {
			symbol: 'magnifyingglass',
			title: searching ? noneFor('trips', screen.query) : nothing
		})
	}
	return list<never>(system, {
		key: screen.pastOpen ? 'past' : 'home',
		rows: [
			shareSection(screen, theme),
			...Array.map(days, (day: TripDay) =>
				section<never>(
					system,
					day.id,
					PLACE_WORDS.day(day),
					Array.map(boardingOrder(day), leg => legRow(leg, theme))
				)
			)
		],
		selection: {
			id: shownItem<string>({beside: layout.beside, chosen: screen.selection.id, opensOn: screen.defaultId}),
			select: screen.chosen
		}
	})
}
