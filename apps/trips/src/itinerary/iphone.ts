import type {Native} from '@effect/ui-native'

import {Array, Option, pipe} from 'effect'

import type {View} from 'effect/ui'

import {deleteItem} from '@deslop/components/components'
import type {Components} from '@deslop/components/components'
import type {PaneLeaf, PaneRead, RowOptions, Selection, SheetOptions} from '@deslop/components/model'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {colors, styles} from '@deslop/components/styles'

import type {TripsScreen} from '#app'

import {ACROSS, COLUMN, present} from './shared.ts'

import {travelOptions} from '#flights/shared.ts'
import {MARK} from '#home/screen.ts'
import {selectFlight, travelCaption} from '#itinerary/screen.ts'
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
	row: FlightRow,
	options: {activeId?: string; canDelete?: boolean; connection?: boolean; wide: boolean}
) {
	const title = options.wide ? Option.getOrElse(row.short, () => row.item.title) : row.item.title
	return ui.row(host, {
		item: {...row.item, title},
		...Option.match(row.moved, {
			onNone: () => ({}),
			onSome: moved => ({
				trailing: ui.view(host, {style: {...ACROSS, gap: 6}}, [
					ui.text(host, {...styles.line, textDecorationLine: 'line-through'}, moved.was),
					ui.text(host, styles.line, moved.current)
				])
			})
		}),
		active: Option.exists(row.target, target => target === options.activeId),
		...pipe(
			row.target,
			Option.filter(() => options.canDelete === true),
			Option.match({
				onNone: () => ({}),
				onSome: target => ({
					// Delete lives only under the swipe, as in Apple's lists.
					actions: {
						choose: screen.requestDelete,
						items: [],
						label: title,
						swipe: deleteItem(target, {disabled: screen.pending})
					}
				})
			})
		),
		muted: row.muted,
		...Option.match(row.glyph, {
			onNone: () => ({}),
			onSome: glyph => ({
				cover: ui.chip(host, {
					problem: Option.exists(row.item.problem, problem => problem.status === 'error'),
					symbol: glyph
				})
			})
		}),
		...Option.match(row.target, {
			onNone: () => ({}),
			onSome: target => ({select: selectFlight(screen, target, {connection: options.connection === true})})
		})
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
					.prop('label', `Time to ${question.place}`)
					.prop('selection', Option.getOrUndefined(Option.map(question.minutes, minutes => `${minutes}`)))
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
			ui.caption(host, travelCaption(question))
		],
		dismiss: screen.dismiss,
		height: 0.7,
		label: question.place,
		open: true,
		toolbar: {actions: [{id: 'close', label: 'Not now', symbol: 'xmark'}], choose: screen.toolbar.choose}
	} satisfies SheetOptions<PhoneLeaf>
}

export function section(host: PhoneHost, ui: PhoneUi, title: string, rows: readonly PhoneLeaf[]) {
	return ui.section(host, title, ui.view(host, {}, rows))
}

export function travelNotice(host: PhoneHost, ui: PhoneUi, screen: TripsScreen) {
	return screen.travelFailed ? [ui.notice(host, 'Couldn’t refresh travel times', Option.some(screen.reload))] : []
}

// What the list shows: the next step large on a narrow list, a section for each trip and for the past, and the way to the airport; on the open Duo a section for each day.
export function itineraryRows(
	host: PhoneHost,
	ui: PhoneUi,
	screen: TripsScreen,
	list: Itinerary,
	options: {activeId: Selection['id']; compact: boolean; wide: boolean}
) {
	function rows(items: readonly FlightRow[]) {
		return Array.map(items, row =>
			flightRow(host, ui, screen, row, {
				...Option.match(options.activeId, {onNone: () => ({}), onSome: id => ({activeId: id})}),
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
		...present(
			Option.filter(list.hero, () => !options.wide),
			hero =>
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
							{color: colors.ink, fontSize: 34, fontWeight: '700', lineHeight: 40, opacity: hero.pending ? 0.55 : 1},
							hero.value
						),
						...present(hero.was, was => ui.text(host, {...styles.line, textDecorationLine: 'line-through'}, was)),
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
				...(Option.isSome(options.activeId) && Option.exists(screen.board, board => board.toAirport)
					? Array.empty()
					: travelNotice(host, ui, screen))
			])
		),
		...(list.coming
			? []
			: [ui.view(host, {style: {paddingBlock: 12, paddingInline: 6}}, [ui.caption(host, 'No upcoming flights')])]),
		...(Array.isReadonlyArrayNonEmpty(list.past)
			? [ui.view(host, {key: 'past'}, [section(host, ui, 'Past', rows(list.past))])]
			: [])
	]
}

// What the list says when it holds no flight: the way to add one, or that the saved board has none.
export function quietOf(host: PhoneHost, ui: PhoneUi, screen: TripsScreen) {
	if (!Option.exists(screen.itinerary, list => !list.coming && Array.isReadonlyArrayEmpty(list.past))) return undefined
	if (screen.local) return ui.message(host, 'No flights in the saved board', [])
	return ui.empty(host, {line: 'Add booking', mark: MARK, press: screen.paste, title: 'No bookings yet'})
}

// A first read that failed keeps the list and its rail, with the error and Retry inside.
export function listStateOf(screen: TripsScreen): PaneRead {
	if (screen.loading) return {state: 'loading'}
	const failure = Option.getOrUndefined(screen.failure)
	if (failure !== undefined) return {retry: screen.reload, state: 'failed', text: failure}
	if (screen.local) return {retry: screen.reload, state: 'stale', text: 'Last known board · Not current'}
	if (screen.stale) return {retry: screen.reload, state: 'stale', text: 'Couldn’t refresh flights'}
	return {state: 'ready'}
}
