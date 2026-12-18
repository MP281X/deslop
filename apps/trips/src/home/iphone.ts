import {Array, Function, Option, Predicate, String, Struct, pipe} from 'effect'

import {noneFor, noneOf} from '@deslop/components/format'
import {text} from '@deslop/components/native/grouped'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {list, meter, row, section, statusChip} from '@deslop/components/native/pane'
import type {ColumnLayout} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {shownItem} from '@deslop/components/panes'
import {STATE_SYMBOLS, sectionOf} from '@deslop/components/sections'
import type {State} from '@deslop/components/tokens'
import {iphonePalettes} from '@deslop/components/tokens'

import type {TripsScreen} from '#app'

import {SECTIONS, TRIPS_WORDS, rowOf, shownDays} from './screen.ts'
import type {NextTrain} from './screen.ts'

import {shareSection} from '#capture/iphone.ts'
import {PLACE_WORDS} from '#flights/shared.ts'
import type {Itinerary, Leg} from '#itinerary/screen.ts'

const MODE_NAMES = {airplane: 'Flight', bus: 'Bus', 'train.side.front.car': 'Train'} as const satisfies Record<
	Leg['symbol'],
	string
>

const LEADING = Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})
const TRAILING = Modifier.cases.frame.make({alignment: Option.some('trailing'), maxWidth: Option.some(Infinity)})
const LABEL = Modifier.cases.font.make({textStyle: Option.some('footnote')})
const CLOCK = Modifier.cases.font.make({
	design: Option.some('monospaced'),
	textStyle: Option.some('title'),
	weight: Option.some('semibold')
})
const TILE = Modifier.cases.font.make({
	design: Option.some('monospaced'),
	textStyle: Option.some('title2'),
	weight: Option.some('semibold')
})
const STRUCK = Modifier.cases.strikethrough.make({isActive: true, pattern: 'solid'})
const NUMERIC = Modifier.cases.contentTransition.make({transitionType: 'numericText'})

// Only what went wrong or runs late takes its state's ink in a row's line.
function isAlarm(lead: {readonly state: State}) {
	return lead.state === 'error' || lead.state === 'warning'
}

function inkOf(theme: Theme, state: Option.Option<State>) {
	return Option.toArray(
		Option.map(state, found => Modifier.cases.foregroundStyle.make({style: iphonePalettes[theme.scheme][found]}))
	)
}

// A figure under its label, such as Platform 6, with what it was struck before it when it moved.
function figure(
	theme: Theme,
	item: {
		readonly label: string
		readonly note?: string | undefined
		readonly tone: Option.Option<State>
		readonly value: string
		readonly was: Option.Option<string>
	},
	options: {readonly font: Modifier; readonly trailing: boolean}
) {
	const alignment = options.trailing && !theme.large ? 'trailing' : 'leading'
	return system
		.Column<never>()
		.key(item.label)
		.prop('alignment', alignment)
		.prop('spacing', 2)
		.prop('modifiers', [
			options.trailing && !theme.large ? TRAILING : LEADING,
			Modifier.cases.accessibilityElement.make({children: 'combine'})
		])
		.children(
			text(item.label, [LABEL, SECONDARY]),
			system
				.Stack<never>()
				.prop('alignment', 'firstTextBaseline')
				.prop('spacing', 6)
				.children(
					...Option.toArray(
						Option.map(item.was, was =>
							text(was, [LABEL, SECONDARY, STRUCK, Modifier.cases.accessibilityLabel.make({label: `was ${was}`})])
						)
					),
					text(item.value, [options.font, NUMERIC, ...inkOf(theme, item.tone)])
				),
			Predicate.isNotUndefined(item.note) && text(item.note, [LABEL, SECONDARY])
		)
}

// The train the home leads with, as the Live Activity shows it: its number and state, both times with a late one beside its struck booked time, how far along it is and how late, then its platform, coach and seat. A tap opens its day.
function heroCard(theme: Theme, train: NextTrain) {
	const columns = theme.large ? system.Column<never>().prop('alignment', 'leading') : system.Stack<never>()
	return system
		.Column<never>()
		.key(`next:${train.id}`)
		.prop('alignment', 'leading')
		.prop('spacing', 12)
		.prop('modifiers', [
			Modifier.cases.rowAnchor.make({key: train.id, selects: Option.some(train.id)}),
			Modifier.cases.tag.make({tag: train.id}),
			Modifier.cases.contentShape.make({shape: 'rectangle'}),
			Modifier.cases.padding.make({bottom: Option.some(4), top: Option.some(4)})
		])
		.children(
			system
				.Stack<never>()
				.prop('spacing', 8)
				.children(
					system
						.Image<never>()
						.prop('systemName', train.symbol)
						.prop('modifiers', [SECONDARY, Modifier.cases.accessibilityLabel.make({label: MODE_NAMES[train.symbol]})]),
					text(train.service, [Modifier.cases.font.make({textStyle: Option.some('subheadline')}), LEADING]),
					...Option.toArray(
						Option.map(train.state, state => statusChip<never>(system, theme.scheme, state.state, state.text))
					)
				),
			columns
				.prop('spacing', 12)
				.children(
					Array.map(train.times, (time, index) =>
						figure(theme, {...time, note: time.place}, {font: CLOCK, trailing: index > 0})
					)
				),
			meter<never>(system, theme.scheme, train.progress, {label: train.remaining, tone: 'ink'}),
			system
				.Stack<never>()
				.children(
					text(train.remaining, [LABEL, SECONDARY, LEADING]),
					...Option.toArray(
						Option.map(train.lateness, lateness =>
							text(lateness.text, [LABEL, NUMERIC, ...inkOf(theme, lateness.state)])
						)
					)
				),
			columns
				.key('tiles')
				.prop('spacing', 12)
				.children(Array.map(train.tiles, tile => figure(theme, tile, {font: TILE, trailing: false})))
		)
}

export function home(screen: TripsScreen, theme: Theme, flights: Itinerary, layout: ColumnLayout) {
	const searching = String.isNonEmpty(String.trim(screen.query))
	const days = shownDays(flights, screen.section, screen.query)
	const hero = Option.filter(screen.nextTrain, () => !searching && screen.section === 'upcoming')
	const shown = Option.map(hero, Struct.get('id'))
	const groups = Array.flatMap(days, day => {
		const legs = Array.filter(day.legs, leg => !Option.contains(shown, leg.id))
		return Array.isReadonlyArrayEmpty(legs) ? [] : [{...day, legs}]
	})
	if (Option.isNone(hero) && Array.isReadonlyArrayEmpty(groups) && Array.isReadonlyArrayEmpty(screen.shares.answered)) {
		if (searching) {
			return unavailable<never>(system, {symbol: STATE_SYMBOLS.search, title: noneFor('trains', screen.query)})
		}
		const symbol = sectionOf(SECTIONS, screen.section).symbol
		if (flights.count === 0) return unavailable<never>(system, {...TRIPS_WORDS.noTrips, symbol})
		return unavailable<never>(system, {symbol, title: noneOf(`${screen.section} trips`)})
	}
	return list<never>(system, {
		key: searching ? 'found' : screen.section,
		rows: [
			shareSection(screen, theme),
			...Option.toArray(
				Option.map(hero, train => section<never>(system, 'next', train.heading, heroCard(theme, train)))
			),
			...Array.map(groups, day =>
				section<never>(
					system,
					day.id,
					PLACE_WORDS.day(day),
					// One train as a row: its stations, its line led by its state word in that state's ink, and trailing when it leaves over where its travellers sit.
					Array.map(day.legs, leg => {
						const found = rowOf(leg)
						return row<never>(system, theme, {
							id: leg.id,
							label: found.label,
							mark: system
								.Image<never>()
								.prop('systemName', found.symbol)
								.prop('modifiers', [
									SECONDARY,
									Modifier.cases.accessibilityLabel.make({label: MODE_NAMES[found.symbol]})
								]),
							name: found.title,
							nameMiddle: true,
							secondary: found.places,
							subtitle: Option.match(found.lead, {onNone: () => found.line, onSome: lead => lead.text}),
							subtitleColor: Option.getOrUndefined(
								pipe(
									found.lead,
									Option.filter(isAlarm),
									Option.map(lead => iphonePalettes[theme.scheme][lead.state])
								)
							),
							subtitleDetail: Option.match(found.lead, {
								onNone: Function.constUndefined,
								onSome: lead => String.slice(found.line, lead.text.length)
							}),
							value: found.time,
							valueColor: Option.getOrUndefined(Option.map(found.timeTone, tone => iphonePalettes[theme.scheme][tone]))
						})
					})
				)
			)
		],
		selection: {
			id: shownItem<string>({beside: layout.beside, chosen: screen.selection.id, opensOn: Option.none()}),
			select: screen.chosen
		}
	})
}
