import {Array, Option, String} from 'effect'

import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {list, section} from '@deslop/components/native/pane'
import type {ColumnLayout} from '@deslop/components/native/split'
import type {ColumnAlignment} from '@deslop/components/native/swift-ui'
import {NO_SEPARATOR, system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {shownItem} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'

import type {TripsScreen} from '#app'

import {boardingOrder, cardOf} from './screen.ts'

import {shareSection} from '#capture/iphone.ts'
import type {Itinerary, Leg, TripDay} from '#itinerary/screen.ts'

const DIGITS = Modifier.cases.monospacedDigit.make({})
const LEADING = Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})
const BODY = Modifier.cases.font.make({textStyle: Option.some('subheadline')})
const SMALL = Modifier.cases.font.make({textStyle: Option.some('footnote')})
const CODE = Modifier.cases.font.make({textStyle: Option.some('title2'), weight: Option.some('bold')})
const STRONG = Modifier.cases.font.make({textStyle: Option.some('headline')})

function text(value: string, modifiers: readonly Modifier[] = []) {
	return system.Text<never>().prop('text', value).prop('modifiers', modifiers)
}

function legCard(leg: Leg, theme: Theme, layout: ColumnLayout) {
	const palette = iphonePalettes[theme.scheme]
	const short = layout.beside && !theme.large
	const card = cardOf(leg)
	const highlight = theme.scheme === 'dark' ? palette.highlight : palette.warning
	function value(label: string, options: {readonly changed: boolean}, modifiers: readonly Modifier[]) {
		return text(
			label,
			options.changed
				? [
						...Array.filter(modifiers, modifier => modifier !== SECONDARY),
						Modifier.cases.foregroundStyle.make({style: highlight}),
						Modifier.cases.accessibilityLabel.make({label: `Changed to ${label}`})
					]
				: modifiers
		)
	}
	function endpoint(alignment: ColumnAlignment, name: string, time: string, options: {readonly changed: boolean}) {
		return system
			.Column<never>()
			.prop('alignment', alignment)
			.prop('spacing', 4)
			.children(text(name, [CODE]), value(time, options, [BODY, DIGITS, SECONDARY]))
	}
	function rule() {
		return system
			.Spacer<never>()
			.prop('minLength', 0)
			.prop('modifiers', [
				Modifier.cases.frame.make({height: Option.some(1)}),
				Modifier.cases.background.make({style: palette.hairline})
			])
	}
	const gate = Option.getOrUndefined(
		Option.map(leg.gate, post =>
			value(short ? post.value : `${post.label} ${post.value}`, post, short ? [STRONG, SECONDARY] : [BODY])
		)
	)
	const route = short
		? system
				.Stack<never>()
				.prop('spacing', 6)
				.children(text(card.route, [STRONG, LEADING]), gate)
		: system
				.Stack<never>()
				.prop('spacing', 8)
				.children(
					endpoint('leading', leg.fromShort, leg.departs, {changed: leg.departsChanged}),
					system
						.Stack<never>()
						.prop('spacing', 0)
						.children(
							rule(),
							system
								.Image<never>()
								.prop('systemName', leg.symbol)
								.prop('modifiers', [SECONDARY, Modifier.cases.accessibilityHidden.make({hidden: true})]),
							rule()
						),
					endpoint('trailing', leg.toShort, leg.arrives, {changed: leg.arrivesChanged})
				)
	const facts = theme.large ? system.Column<never>().prop('alignment', 'leading') : system.Stack<never>()
	const service = short
		? system
				.Stack<never>()
				.prop('spacing', 2)
				.children(
					value(leg.number, {changed: leg.numberChanged}, [SMALL, SECONDARY]),
					text(' · ', [SMALL, SECONDARY]),
					value(leg.departs, {changed: leg.departsChanged}, [SMALL, DIGITS, SECONDARY]),
					text('–', [SMALL, SECONDARY]),
					value(leg.arrives, {changed: leg.arrivesChanged}, [SMALL, DIGITS, SECONDARY])
				)
		: facts
				.prop('spacing', 6)
				.children(
					value(leg.number, {changed: leg.numberChanged}, [BODY]),
					!theme.large && system.Spacer<never>(),
					gate,
					!theme.large && system.Spacer<never>(),
					...Option.toArray(Option.map(card.seat, seat => text(seat, [BODY, SECONDARY])))
				)
	return system
		.Column<never>()
		.key(leg.id)
		.prop('alignment', 'leading')
		.prop('spacing', short ? 3 : 12)
		.prop('modifiers', [
			LEADING,
			Modifier.cases.padding.make(short ? {bottom: Option.some(3), top: Option.some(3)} : {all: Option.some(16)}),
			...(short
				? []
				: [
						Modifier.cases.background.make({
							cornerRadius: Option.some(20),
							shape: Option.some('roundedRectangle'),
							style: palette.group
						}),
						Modifier.cases.listRowBackground.make({color: palette.canvas})
					]),
			NO_SEPARATOR,
			Modifier.cases.rowAnchor.make({key: leg.id}),
			Modifier.cases.tag.make({tag: leg.id}),
			Modifier.cases.contentShape.make({shape: 'rectangle'}),
			Modifier.cases.accessibilityElement.make({children: 'combine'})
		])
		.children(
			route,
			service,
			String.isNonEmpty(leg.state.text) &&
				text(leg.state.text, [SMALL, Modifier.cases.foregroundStyle.make({style: palette[leg.state.state]})]),
			...Option.toArray(
				Option.map(card.warning, change =>
					text(change.instruction, [SMALL, Modifier.cases.foregroundStyle.make({style: palette.warning})])
				)
			)
		)
}

export function home(screen: TripsScreen, theme: Theme, flights: Itinerary, layout: ColumnLayout) {
	function dayRow(day: TripDay) {
		return section<never>(
			system,
			day.id,
			`${day.title} · ${day.destination}`,
			Array.map(boardingOrder(day), leg => legCard(leg, theme, layout))
		)
	}
	return list<never>(system, {
		key: 'home',
		rows: [
			shareSection(screen, theme),
			...Array.map(flights.upcoming, dayRow),
			Array.isReadonlyArrayNonEmpty(flights.past) &&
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
		],
		selection: {
			id: shownItem<string>({beside: layout.beside, chosen: screen.selection.id, opensOn: screen.defaultId}),
			select: screen.chosen
		}
	})
}
