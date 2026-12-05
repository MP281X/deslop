import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Layer, Option} from 'effect'

import type {View} from 'effect/ui'

import {deleteItem} from '@deslop/components/components'
import type {Components} from '@deslop/components/components'
import type {Absent, PaneLeaf, RowOptions, Selection, SheetOptions} from '@deslop/components/model'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {spotlight} from '@deslop/components/native/spotlight'
import {colors, styles} from '@deslop/components/styles'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {Shell} from '@deslop/runtime/client/shell'

import type {TripsScreen} from '#app'
import {layerTrips} from '#reads'

import {ACROSS, COLUMN, present, when} from './shared.ts'

import {TripsReads} from '#board/screen.ts'
import {routeOf, travelOptions} from '#flights/shared.ts'
import {TripsRoute, flightRoute} from '#itinerary/contract.ts'
import {selectFlight} from '#itinerary/screen.ts'
import type {FlightRow, Itinerary, TravelQuestion} from '#itinerary/screen.ts'
import {heroStatus} from '#pass/screen.ts'

export type PhoneHost = Native.H<never>
export type PhoneLeaf = PaneLeaf<Native.NoTextInput<never>>
export type PhoneUi = Components<PhoneHost, PhoneLeaf, View.Content<never>>

// A flight remains selectable and deletable whichever way the directory draws it.
export function flightRow(
	host: PhoneHost,
	ui: PhoneUi,
	screen: TripsScreen,
	row: FlightRow & {inbound?: string | Absent},
	options: {wide: boolean; activeId?: string; canDelete?: boolean; connection?: boolean}
) {
	const title = Boolean.match(options.wide, {onFalse: () => row.item.title, onTrue: () => row.short ?? row.item.title})
	return ui.row(host, {
		item: {...row.item, title},
		...(row.moved !== undefined && {
			trailing: ui.view(host, {style: {...ACROSS, gap: 6}}, [
				ui.text(host, {...styles.line, textDecorationLine: 'line-through'}, row.moved.was),
				ui.text(host, styles.line, row.moved.current)
			])
		}),
		active: row.target !== undefined && row.target === options.activeId,
		...(row.target !== undefined &&
			options.canDelete === true && {
				actions: {
					choose: screen.requestDelete,
					items: [deleteItem(row.target, screen.pending)],
					label: title,
					swipe: row.target
				}
			}),
		muted: row.muted,
		...(row.inbound !== undefined && {status: {label: row.inbound, presentation: 'led', tone: 'warning'}}),
		...(row.glyph !== undefined && {
			cover: ui.chip(host, {problem: row.item.problem?.status === 'error', symbol: row.glyph})
		}),
		...(row.target !== undefined && {select: selectFlight(screen, row.target, options.connection === true)})
	} satisfies RowOptions<PhoneLeaf>)
}

// The sheet that asks how long the way to an airport takes: the times as one choice, the saved one marked, and the airport named.
export function timeSheet(host: PhoneHost, ui: PhoneUi, system: ExpoUi, screen: TripsScreen, question: TravelQuestion) {
	return {
		actions: [],
		body: [
			screen.chooseTime(
				system
					.Picker<never>()
					.key('airport-time')
					.prop('label', `Time to ${question.city} airport`)
					.prop(
						'selection',
						Option.getOrUndefined(Option.map(Option.fromUndefinedOr(question.minutes), minutes => `${minutes}`))
					)
					.prop('modifiers', [{$type: 'pickerStyle', style: 'inline'}])
					.children(
						system
							.Slot<never>()
							.prop('name', 'content')
							.children(
								Array.map(travelOptions(question.minutes), option =>
									system
										.Text<never>()
										.key(`${option.minutes}`)
										.prop('text', option.label)
										.prop('modifiers', [{$type: 'tag', tag: `${option.minutes}`}])
								)
							)
					),
				'selectionChange'
			),
			ui.caption(
				host,
				`Trips tells you when to leave for flights from ${question.airport}: an hour before departure at the airport, less this trip.`
			)
		],
		dismiss: screen.dismiss,
		height: 0.7,
		label: `${question.city} airport`,
		open: true,
		toolbar: {actions: [{id: 'close', label: 'Not now', symbol: 'xmark'}], choose: screen.toolbar.choose}
	} satisfies SheetOptions<PhoneLeaf>
}

export function section(host: PhoneHost, ui: PhoneUi, title: string, rows: readonly PhoneLeaf[]) {
	return ui.section(host, title, ui.view(host, {}, rows))
}

export function travelNotice(host: PhoneHost, ui: PhoneUi, screen: TripsScreen) {
	return when(screen.travelFailed, () => ui.notice(host, 'Couldn’t refresh travel times', screen.reload))
}

// What the list shows: the next step large on a narrow list, a section for each trip and for the past, and the way to the airport; on the open Duo a section for each day.
export function itineraryRows(
	host: PhoneHost,
	ui: PhoneUi,
	screen: TripsScreen,
	list: Itinerary,
	options: {activeId: Selection['id']; compact: boolean; wide: boolean}
) {
	function rows(items: readonly (FlightRow & {inbound?: string | Absent})[]) {
		return Array.map(items, row =>
			flightRow(host, ui, screen, row, {
				...(options.activeId !== undefined && {activeId: options.activeId}),
				canDelete: !screen.local,
				wide: options.wide
			})
		)
	}
	if (options.compact) {
		return Array.map(list.directory, group =>
			ui.view(host, {key: group.name}, [section(host, ui, group.name, rows(group.rows))])
		)
	}
	return [
		// A step said large: its label, its value with what it was struck through, and how long is left.
		...present(Boolean.match(options.wide, {onFalse: () => list.hero, onTrue: Function.constUndefined}), hero =>
			ui.view(host, {style: {...COLUMN, gap: 4, paddingBlock: 12, paddingInline: 6}}, [
				ui.view(host, {style: styles.titleLine}, [
					...present(heroStatus(hero), found =>
						ui.view(host, {decorative: true, style: {...styles.dot, backgroundColor: colors[found]}}, [])
					),
					ui.text(host, styles.line, hero.label)
				]),
				ui.view(host, {style: {...ACROSS, alignItems: 'baseline', flexWrap: 'wrap', gap: 8}}, [
					ui.text(
						host,
						{
							color: colors.ink,
							fontSize: 34,
							fontWeight: '700',
							lineHeight: 40,
							opacity: Boolean.match(hero.pending, {onFalse: Function.constant(1), onTrue: Function.constant(0.55)})
						},
						hero.value
					),
					...present(Option.getOrUndefined(hero.was), was =>
						ui.text(host, {...styles.line, textDecorationLine: 'line-through'}, was)
					),
					ui.view(host, {style: {...ACROSS, flex: 1, justifyContent: 'flex-end'}}, [
						ui.text(host, styles.line, hero.right)
					])
				])
			])
		),
		...Array.map(list.trips, (trip, index) =>
			ui.view(host, {key: `${index}`}, [section(host, ui, trip.name, rows(trip.rows))])
		),
		...present(list.airport, found =>
			section(host, ui, '', [
				...rows([found]),
				...Boolean.match(options.activeId !== undefined && screen.board?.toAirport === true, {
					onFalse: () => travelNotice(host, ui, screen),
					onTrue: Array.empty
				})
			])
		),
		...when(!list.coming, () =>
			ui.view(host, {style: {paddingBlock: 12, paddingInline: 6}}, [ui.caption(host, 'No upcoming flights')])
		),
		...when(Array.isReadonlyArrayNonEmpty(list.past), () =>
			ui.view(host, {key: 'past'}, [section(host, ui, 'Past', rows(list.past))])
		)
	]
}

// Spotlight finds each flight by its route, and opens it.
export const indexed = Layer.provideMerge(
	spotlight(
		TripsRoute,
		Shell,
		isDeniedCause,
		TripsReads.useSync(reads => get => {
			const owner = get(reads.owner)
			if (owner === undefined) return undefined
			return get(reads.boardAtoms(owner))
		}),
		board =>
			Array.map(board.flights, flight => ({id: TripsRoute.print(flightRoute(flight.id)), title: routeOf(flight)}))
	),
	layerTrips
)
