import {Array, Option, String, Struct, pipe} from 'effect'

import {noneFor, noneOf} from '@deslop/components/format'
import {text} from '@deslop/components/native/grouped'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {list, row, section} from '@deslop/components/native/pane'
import {routeStrip} from '@deslop/components/native/route'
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
import type {Itinerary, Leg} from '#itinerary/screen.ts'

const MODE_NAMES = {airplane: 'Flight', bus: 'Bus', 'train.side.front.car': 'Train'} as const satisfies Record<
	Leg['symbol'],
	string
>

const LEADING = Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})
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

const DEPARTURE = Modifier.cases.font.make({textStyle: Option.some('largeTitle'), weight: Option.some('bold')})
const FIGURE = Modifier.cases.font.make({textStyle: Option.some('title3'), weight: Option.some('semibold')})
const SERVICE = Modifier.cases.font.make({textStyle: Option.some('headline')})
const DIGITS = Modifier.cases.monospacedDigit.make({})
const ONE_LINE = Modifier.cases.lineLimit.make({limit: 1})
const FIXED = Modifier.cases.fixedSize.make({horizontal: true, vertical: Option.none()})

// The board the home leads with while a train is within a day of leaving: its number and countdown, the actual departure bold beside the booked one struck and how late it runs, its stations, the platform with the one it moved from, the coach and seat, and the day drawn to scale with any tight change in the warning ink. Nothing carries a label. A tap opens its day.
function boardCard(theme: Theme, train: NextTrain) {
	const palette = iphonePalettes[theme.scheme]
	const warning = Modifier.cases.foregroundStyle.make({style: palette.warning})
	// A train that will not run says why in place of its countdown, in the error ink.
	const countdownInk = Option.exists(train.state, found => found.state === 'error')
		? inkOf(theme, Option.some<State>('error'))
		: []
	return system
		.Column<never>()
		.key(`board:${train.id}`)
		.prop('alignment', 'leading')
		.prop('spacing', 10)
		.prop('modifiers', [
			Modifier.cases.rowAnchor.make({key: train.id, selects: Option.some(train.id)}),
			Modifier.cases.tag.make({tag: train.id}),
			Modifier.cases.contentShape.make({shape: 'rectangle'}),
			Modifier.cases.padding.make({bottom: Option.some(6), top: Option.some(6)})
		])
		.children(
			system
				.Stack<never>()
				.prop('alignment', 'firstTextBaseline')
				.prop('spacing', 8)
				.children(
					system
						.Image<never>()
						.prop('systemName', train.symbol)
						.prop('modifiers', [SECONDARY, Modifier.cases.accessibilityLabel.make({label: MODE_NAMES[train.symbol]})]),
					text(Array.headNonEmpty(String.split(train.service, ' · ')), [SERVICE, DIGITS, LEADING]),
					text(train.countdown, [SERVICE, DIGITS, NUMERIC, ...countdownInk])
				),
			system
				.Stack<never>()
				.prop('alignment', 'firstTextBaseline')
				.prop('spacing', 8)
				.prop('modifiers', [Modifier.cases.accessibilityElement.make({children: 'combine'})])
				.children(
					text(train.departure.value, [
						DEPARTURE,
						DIGITS,
						NUMERIC,
						ONE_LINE,
						FIXED,
						...inkOf(theme, train.departure.tone)
					]),
					...Option.toArray(
						Option.map(train.departure.was, was =>
							text(was, [
								SERVICE,
								DIGITS,
								SECONDARY,
								STRUCK,
								ONE_LINE,
								Modifier.cases.accessibilityLabel.make({label: `booked ${was}`})
							])
						)
					),
					...Option.toArray(
						Option.map(train.delay, delay => text(delay, [SERVICE, DIGITS, NUMERIC, ONE_LINE, warning]))
					)
				),
			text(train.stations, [Modifier.cases.font.make({textStyle: Option.some('subheadline')}), SECONDARY, LEADING]),
			system
				.Stack<never>()
				.prop('alignment', 'firstTextBaseline')
				.prop('spacing', 8)
				.children(
					...Option.toArray(
						Option.map(train.platform, platform =>
							system
								.Stack<never>()
								.prop('alignment', 'firstTextBaseline')
								.prop('spacing', 6)
								.prop('modifiers', [Modifier.cases.accessibilityElement.make({children: 'combine'})])
								.children(
									text(platform.value, [FIGURE, DIGITS, ...(Option.isSome(platform.was) ? [warning] : [])]),
									...Option.toArray(
										Option.map(platform.was, was =>
											text(`was ${was}`, [
												Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
												DIGITS,
												warning
											])
										)
									)
								)
						)
					),
					system.Spacer<never>(),
					...Option.toArray(Option.map(train.places, places => text(places, [FIGURE, DIGITS])))
				),
			routeStrip<never>(theme.scheme, train.route, `route:${train.id}`)
		)
}

// A day as a one-line row has room for it: `Today`, else `18 Dec` without its weekday.
function shortDay(day: {readonly date: string; readonly title: string}) {
	return day.title === 'Today' ? day.title : pipe(day.date, String.split(' '), Array.drop(1), Array.join(' '))
}

export function home(screen: TripsScreen, theme: Theme, flights: Itinerary, layout: ColumnLayout) {
	const searching = String.isNonEmpty(String.trim(screen.query))
	const days = shownDays(flights, screen.section, screen.query)
	const hero = Option.filter(screen.nextTrain, () => !searching && screen.section === 'upcoming')
	if (Array.isReadonlyArrayEmpty(days) && Array.isReadonlyArrayEmpty(screen.shares.answered)) {
		if (searching) {
			return unavailable<never>(system, {symbol: STATE_SYMBOLS.search, title: noneFor('trains', screen.query)})
		}
		const symbol = sectionOf(SECTIONS, screen.section).symbol
		if (flights.count === 0) return unavailable<never>(system, {...TRIPS_WORDS.noTrips, symbol})
		return unavailable<never>(system, {symbol, title: noneOf(`${screen.section} trips`)})
	}
	const leading = Option.filter(hero, Struct.get('soon'))
	const laterTitle = Option.isSome(leading) ? 'Later' : ''
	const later = pipe(
		days,
		Array.flatMap(day =>
			pipe(
				day.legs,
				// Under the board, neither its train nor one that already arrived.
				Array.filter(
					leg => Option.isNone(leading) || (!leg.past && !Option.exists(leading, train => train.id === leg.id))
				),
				Array.map(leg => ({day, leg}))
			)
		),
		// A coming train on one line, as a departures list sets it: the day, the stations' short names, and when it leaves, in the warning ink when it moved; trouble takes the line under it.
		Array.map(entry => {
			const found = rowOf(entry.leg)
			const alarm = Option.filter(found.lead, isAlarm)
			return row<never>(system, theme, {
				id: entry.leg.id,
				label: found.label,
				mark: text(shortDay(entry.day), [
					Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
					DIGITS,
					SECONDARY,
					Modifier.cases.frame.make({alignment: Option.some('leading'), width: Option.some(64)})
				]),
				name: `${entry.leg.fromShort} → ${entry.leg.toShort}`,
				nameMiddle: true,
				subtitle: Option.getOrUndefined(Option.map(alarm, Struct.get('text'))),
				subtitleColor: Option.getOrUndefined(Option.map(alarm, lead => iphonePalettes[theme.scheme][lead.state])),
				value: found.time,
				valueColor: Option.getOrUndefined(Option.map(found.timeTone, tone => iphonePalettes[theme.scheme][tone]))
			})
		})
	)
	return list<never>(system, {
		grouped: true,
		key: searching ? 'found' : screen.section,
		rows: [
			shareSection(screen, theme),
			...Option.toArray(
				Option.map(leading, train => section<never>(system, 'next', train.heading, boardCard(theme, train)))
			),
			...(Array.isReadonlyArrayNonEmpty(later) ? [section<never>(system, 'coming', laterTitle, later)] : [])
		],
		selection: {
			id: shownItem<string>({
				beside: layout.beside,
				chosen: screen.selection.id,
				// The open day is the next train's, so its board is the row selected beside it.
				opensOn: Option.flatMap(screen.board, () => Option.map(screen.nextTrain, Struct.get('id')))
			}),
			select: screen.chosen
		}
	})
}
