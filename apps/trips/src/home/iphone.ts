import {Array, Option, Predicate, Struct} from 'effect'

import {command, iconModifiers} from '@deslop/components/native/commands'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {list, row, section} from '@deslop/components/native/pane'
import type {ColumnLayout} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {shownItem} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'

import type {TripsScreen} from '#app'

import {ticketActions} from './screen.ts'

import {shareSection} from '#capture/iphone.ts'
import type {Itinerary, TripDay, TripDocument} from '#itinerary/screen.ts'

export function ticketButton(screen: TripsScreen, documents: readonly TripDocument[], title: string) {
	const ticket = documents[0]
	if (Predicate.isUndefined(ticket)) return undefined
	const actions = ticketActions(screen, documents)
	if (!Array.isReadonlyArrayNonEmpty(actions)) return undefined
	if (
		Array.some(
			documents,
			doc => Option.contains(screen.openingDocument, doc.id) || Option.contains(screen.downloadingDocument, doc.id)
		)
	) {
		return system.Progress<never>()
	}
	const label = `Tickets for ${title}`
	const modifiers = [
		...iconModifiers(label),
		Modifier.cases.buttonStyle.make({style: 'glass'}),
		Modifier.cases.buttonBorderShape.make({shape: 'circle'})
	]
	const first = Array.headNonEmpty(actions)
	if (actions.length === 1) {
		return screen.openDocument(
			system
				.Button<never>()
				.prop('label', label)
				.prop('systemImage', first.disabled ? 'icloud.and.arrow.down' : 'ticket')
				.prop('modifiers', [...modifiers, Modifier.cases.disabled.make({disabled: first.disabled})]),
			'buttonPress',
			ticket.id
		)
	}
	return system
		.Menu<never>()
		.prop('label', label)
		.prop('systemImage', Array.every(documents, Struct.get('saved')) ? 'ticket' : 'arrow.down')
		.prop('modifiers', modifiers)
		.children(Array.map(actions, item => command<never>(system, item, screen.legAction)))
}

export function home(screen: TripsScreen, theme: Theme, flights: Itinerary, layout: ColumnLayout) {
	function dayRow(day: TripDay) {
		const tone = Option.match(day.badge, {
			onNone: () => (day.past ? iphonePalettes[theme.scheme].ink2 : undefined),
			onSome: badge => iphonePalettes[theme.scheme][badge.state]
		})
		return row<never>(system, theme, {
			action: layout.beside && ticketButton(screen, day.documents, day.label),
			color: tone,
			id: day.id,
			label: day.label,
			mark: system
				.Image<never>()
				.prop('systemName', day.symbol)
				.prop('modifiers', [
					Modifier.cases.foregroundStyle.make({style: tone ?? iphonePalettes[theme.scheme].progress}),
					Modifier.cases.accessibilityHidden.make({hidden: true})
				]),
			name: day.destination,
			subtitle: day.title,
			value: Option.getOrUndefined(Option.map(day.badge, Struct.get('text')))
		})
	}
	return list<never>(system, {
		key: 'home',
		rows: [
			shareSection(screen, theme),
			Array.isReadonlyArrayNonEmpty(flights.upcoming) &&
				section<never>(system, 'upcoming', '', Array.map(flights.upcoming, dayRow)),
			Array.isReadonlyArrayNonEmpty(flights.past) &&
				section<never>(system, 'past', '', [
					screen.togglePast(
						system
							.Button<never>()
							.key('past-toggle')
							.prop('label', 'Past trips')
							.prop('systemImage', screen.pastOpen ? 'chevron.down' : 'chevron.right')
							.prop('modifiers', [
								SECONDARY,
								Modifier.cases.accessibilityLabel.make({
									label: screen.pastOpen ? 'Collapse past trips' : 'Expand past trips'
								})
							]),
						'buttonPress'
					),
					...(screen.pastOpen ? Array.map(flights.past, dayRow) : [])
				])
		],
		selection: {
			id: shownItem<string>({beside: layout.beside, chosen: screen.selection.id, opensOn: screen.defaultId}),
			select: screen.chosen
		}
	})
}
