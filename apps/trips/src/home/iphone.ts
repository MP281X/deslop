import {Array, Option, String, Struct} from 'effect'

import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {list, row, section} from '@deslop/components/native/pane'
import type {ColumnLayout} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {shownItem} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'

import type {TripsScreen} from '#app'

import {boardingOrder, cardOf, changedTo} from './screen.ts'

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

// The past trips under one row that opens and closes them, its count trailing.
function pastToggle(screen: TripsScreen, theme: Theme, count: number) {
	return screen.togglePast(
		system
			.Button<never>()
			.key('past-toggle')
			.prop('modifiers', [
				Modifier.cases.rowAnchor.make({key: 'past-toggle'}),
				Modifier.cases.foregroundStyle.make({style: {hierarchical: 'primary'}}),
				Modifier.cases.accessibilityLabel.make({label: screen.pastOpen ? 'Collapse past trips' : 'Expand past trips'})
			])
			.children(
				row<never>(system, theme, {
					action: system
						.Image<never>()
						.prop('systemName', screen.pastOpen ? 'chevron.down' : 'chevron.right')
						.prop('modifiers', [
							Modifier.cases.font.make({textStyle: Option.some('footnote'), weight: Option.some('semibold')}),
							Modifier.cases.foregroundStyle.make({style: {hierarchical: 'tertiary'}})
						]),
					id: 'past-toggle',
					name: 'Past trips',
					// The button around it carries the row's place.
					role: 'label',
					value: String.String(count)
				})
			),
		'buttonPress'
	)
}

export function home(screen: TripsScreen, theme: Theme, flights: Itinerary, layout: ColumnLayout) {
	function dayRow(day: TripDay) {
		return section<never>(
			system,
			day.id,
			PLACE_WORDS.day(day),
			Array.map(boardingOrder(day), leg => legRow(leg, theme))
		)
	}
	return list<never>(system, {
		key: 'home',
		rows: [
			shareSection(screen, theme),
			...Array.map(flights.upcoming, dayRow),
			Array.isReadonlyArrayNonEmpty(flights.past) &&
				section<never>(system, 'past', '', pastToggle(screen, theme, flights.past.length)),
			...(screen.pastOpen ? Array.map(flights.past, dayRow) : [])
		],
		selection: {
			id: shownItem<string>({beside: layout.beside, chosen: screen.selection.id, opensOn: screen.defaultId}),
			select: screen.chosen
		}
	})
}
