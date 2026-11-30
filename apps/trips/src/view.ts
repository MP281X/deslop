import {Array, Boolean, Function, Option, String, pipe} from 'effect'

import type {Components} from '@deslop/components/components'
import type {Absent, ListOptions, PaneLeaf, RowOptions, Selection, SheetOptions} from '@deslop/components/model'
import {problemScreen, shellProblem} from '@deslop/components/shell'
import {hairline, ink, status, styles} from '@deslop/components/styles'

import {Dialog} from '#app'
import type {TripsScreen} from '#app'

import {heroStatus} from '#itinerary/screen.ts'
import type {BoardingPass, FlightRow, Itinerary} from '#itinerary/screen.ts'
import type {Hero} from '#itinerary/shared.ts'

// Trips' pixel-art mark, the luggage on the icon, as the PNG both hosts draw.
const MARK =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAADUUlEQVR42u2avU8TcRjHP1dJE10LcSA5fEkw0gJDmxgIGDS6NCb+AWwMDBhxQcDFwbhgXMSEGAYGDSuLBE0wSgIJMdKhV6kK+NIiUSMvQYwDNjkH2rNAX2ivP/tr/X2TJvfS3t33k+f53nOXgpKSkpKSkpKSIOm629R1tynr9VWINt/aeg6A6WlMgGh0XpMJgCbSvMfj5eSJagDWN7biIF4gE4gK0Sd4/2EFwAIhW0VoolvA4/Hu2iZbRQg76cDFOhPg+o2rTGzXMzQ4LCUITaTxhCa26wEwjCAzUy+lAqGJNJ4KAEC/z8Glu7NSgKgQaTyTxnuaACwQmcJSJIQKu+ZzNZ4rCKfzCLruFgbBYcd8b3sLWnUdWnWd7QsZ72miq7vTWl/f2OLJ02fCM8Bh+wizozA7mhGE3xmylvt9mU/Z1d1JS9sZa317+5fQHHAU7EhZQPidoazmk+VuPM3CcAdXTplWzpTGJDg7unN7aWoHwFwJ2zrc34y5bwL0TYY1uQGUGAjhzwKygxAPIAcQfmfIGpqy5UUyCDsQ/h2AA4LwO0P4DxCWiaA976lmAPKGIAzAXPAjAL7G4wVtjYTxuQe3S+N9QKEyotDG5QGQBYQo4/IBSANClHF5AcRlroQJPB4rgWeBAoRlIjCLIQf/uRQABUABUAAUAAUgD/VNhrU7ozMlD8DWJDj0LsbnORcAg761XfvSPgWWSQU0xD+WuudcXHj0tewroGHvhtXV7wBUVlYBcOzmFACfbrWVfwtEogsdwAhAc/NZlhbfWvsS+dDb3lJWAIw9lRCIRBcaAW8CRBxKoC9q/SYoM4h8KyAdiH3fS3pXZ6YCUeywtPs+wEiTDUaq22YmEPmq3zjM0mKsaADSGs40PxQCRL9xOFVAG8UCkNcglQ+Ih7998aV5gF3Bm1SJhvQAcgXx/PXO/wZWXTX7jMeD1wsEcgUhzTvBvsmwVqPXmonJ8p6+u9SXFmNEogsdNXpsJMWtOJBvS8oCYN+AdW0sSvjNvj5Pvu1ix7gsALJOlnt6nEIZT+hQkQEcTV7Z3Fx7tfXj5+Xl5QguVxXBYGBvqX9JYfybnQvQJG0Bb41eO1KIHi8VAGlbQpRxWQFw0MlSSUlJSUlJybb+ADW+kYDg1mypAAAAAElFTkSuQmCC'

const COLUMN = {display: 'flex', flexDirection: 'column'} as const
const START = {alignItems: 'flex-start', justifyContent: 'flex-start'} as const
const END = {alignItems: 'flex-end', justifyContent: 'flex-end'} as const
const ACROSS = {alignItems: 'center', display: 'flex', flexDirection: 'row'} as const

// The pieces the hosts draw differently: the sheet that takes a booking and, on the web, how the detail makes room for the next step on a half-folded screen.
export type TripsUi<H, C, S> = Components<H, C, S> & {
	booking: (host: H, screen: TripsScreen) => SheetOptions<C>
	// The boarding pass's parts, with the next step alone above the half fold when there is one.
	posture: (host: H, pass: readonly PaneLeaf<C>[], half?: PaneLeaf<C>) => readonly PaneLeaf<C>[]
	// What went wrong with the last thing asked, over the page.
	stage: (host: H, options: ListOptions<C>, report: string | Absent) => S
}

// What a value that may be absent draws, as one element or none.
function present<A, B>(value: A | Absent, draw: (found: A) => B) {
	return Option.toArray(Option.map(Option.fromUndefinedOr(value), draw))
}

// The elements when the condition holds, none when it does not.
function when<A>(condition: boolean, draw: () => A) {
	return Boolean.match(condition, {onFalse: Array.empty<A>, onTrue: () => [draw()]})
}

// A time at its moment, with the time it was struck through once it moved.
function clock<H, C, S>(host: H, ui: TripsUi<H, C, S>, text: string, moved?: {current: string; was: string}) {
	if (moved === undefined) return ui.text(host, styles.line, text)
	return ui.view(host, {style: {...ACROSS, gap: 6}}, [
		ui.text(host, {...styles.line, textDecorationLine: 'line-through'}, moved.was),
		ui.text(host, styles.line, moved.current)
	])
}

// A flight's row: the route as airport codes where the list is narrow, and a glyph chip that turns red when the flight is in trouble.
function flightRow<H, C, S>(
	host: H,
	ui: TripsUi<H, C, S>,
	screen: TripsScreen,
	row: FlightRow,
	wide: boolean,
	activeId?: string
) {
	const target = row.target
	return ui.row(host, {
		active: target !== undefined && target === activeId,
		item: Boolean.match(wide && row.short !== undefined, {
			onFalse: Function.constant(row.item),
			onTrue: () => ({...row.item, title: row.short ?? row.item.title})
		}),
		muted: row.muted,
		...(row.glyph !== undefined && {
			cover: ui.chip(host, {problem: row.item.problem?.status === 'error', symbol: row.glyph})
		}),
		...(row.moved !== undefined && {trailing: clock(host, ui, row.moved.current, row.moved)}),
		...(target !== undefined && {select: (el, event) => screen.selection.select(el, event, target)})
	} satisfies RowOptions<C>)
}

function section<H, C, S>(host: H, ui: TripsUi<H, C, S>, title: string, rows: readonly C[]) {
	return ui.section(host, title, ui.view(host, {}, rows))
}

function dot<H, C, S>(host: H, ui: TripsUi<H, C, S>, colour: string) {
	return ui.view(host, {decorative: true, style: {...styles.dot, backgroundColor: colour}}, [])
}

function travelNotice<H, C, S>(host: H, ui: TripsUi<H, C, S>, screen: TripsScreen) {
	return when(screen.travelFailed, () => ui.notice(host, 'Couldn’t refresh travel times', screen.reload))
}

// A step said large: its label, its value with what it was struck through, and how long is left.
function figure<H, C, S>(
	host: H,
	ui: TripsUi<H, C, S>,
	hero: Hero,
	padding: {block: number; inline: number},
	note?: string,
	after: readonly PaneLeaf<C>[] = []
) {
	return ui.view(host, {style: {...COLUMN, gap: 4, paddingBlock: padding.block, paddingInline: padding.inline}}, [
		ui.view(host, {style: styles.titleLine}, [
			...present(heroStatus(hero), found => dot(host, ui, status[found])),
			ui.text(host, styles.line, hero.label)
		]),
		ui.view(host, {style: {...ACROSS, alignItems: 'baseline', flexWrap: 'wrap', gap: 8}}, [
			ui.text(
				host,
				{
					color: ink,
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
			ui.view(host, {style: {...ACROSS, flex: 1, justifyContent: 'flex-end'}}, [ui.text(host, styles.line, hero.right)])
		]),
		...present(note, text => ui.text(host, styles.line, text)),
		...after
	])
}

// What the list shows: the next step large on a narrow list, a section for each trip and for the past, and the way to the airport.
function itineraryRows<H, C, S>(
	host: H,
	ui: TripsUi<H, C, S>,
	screen: TripsScreen,
	list: Itinerary,
	wide: boolean,
	activeId: Selection['id']
) {
	function rows(items: readonly FlightRow[]) {
		return Array.map(items, item => flightRow(host, ui, screen, item, wide, activeId))
	}
	return [
		...present(Boolean.match(wide, {onFalse: () => list.hero, onTrue: Function.constUndefined}), hero =>
			figure(host, ui, hero, {block: 12, inline: 6})
		),
		...Array.map(list.trips, (trip, index) =>
			ui.view(host, {key: `${index}`}, [section(host, ui, trip.name, rows(trip.rows))])
		),
		...present(list.airport, found =>
			section(host, ui, '', [
				...rows([found]),
				...Boolean.match(activeId !== undefined && screen.board?.toAirport === true, {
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

// An airport's code large with its city and time under it, lined up to the side the airport is on.
function place<H, C, S>(host: H, ui: TripsUi<H, C, S>, at: BoardingPass['from'], side: typeof END | typeof START) {
	const [time, day] = String.split(at.time, ' ')
	return ui.view(host, {style: {...COLUMN, flex: 1, minWidth: 0, ...side}}, [
		ui.text(host, {color: ink, fontSize: 40, fontWeight: '700', lineHeight: 46}, at.code),
		ui.text(host, styles.line, at.city),
		ui.view(host, {style: {...ACROSS, alignItems: 'baseline', gap: 4}}, [
			ui.text(host, styles.headline, time),
			...present(day, mark => ui.text(host, styles.title, mark))
		]),
		...present(at.moved?.was, was => ui.text(host, {...styles.line, textDecorationLine: 'line-through'}, was))
	])
}

// The terminal, gate, seat and group under a dashed tear, when any is known.
function tear<H, C, S>(host: H, ui: TripsUi<H, C, S>, facts: BoardingPass['facts']) {
	if (Array.isReadonlyArrayEmpty(facts)) return []
	return [
		ui.view(
			host,
			{
				decorative: true,
				style: {
					borderBottomWidth: 0,
					borderColor: hairline,
					borderLeftWidth: 0,
					borderRightWidth: 0,
					borderStyle: 'dashed',
					borderTopWidth: 1,
					marginInline: -20
				}
			},
			[]
		),
		ui.view(
			host,
			{style: {...ACROSS, alignItems: 'flex-start', gap: 8}},
			Array.map(facts, fact =>
				ui.view(host, {key: fact.label, style: {...COLUMN, flex: 1, gap: 2}}, [
					ui.text(host, {...styles.line, fontSize: 12}, fact.label),
					ui.text(host, styles.heading, fact.value)
				])
			)
		)
	]
}

// The boarding pass: the airline, flight and status, the airports and, under a dashed tear, the terminal, gate, seat and group.
function passCard<H, C, S>(host: H, ui: TripsUi<H, C, S>, pass: BoardingPass) {
	return ui.view(host, {style: {...styles.card, ...COLUMN, borderRadius: 26, gap: 16, padding: 20}}, [
		ui.view(host, {style: {...ACROSS, gap: 10}}, [
			ui.chip(host, {size: 30, text: pass.airlineCode}),
			ui.view(host, {style: {flex: 1, minWidth: 0}}, [
				ui.text(host, {...styles.title, fontWeight: '600'}, pass.airline)
			]),
			...present(pass.status, state =>
				ui.view(host, {style: {...ACROSS, gap: 6}}, [
					...present(state.problem, found => dot(host, ui, status[found])),
					ui.text(host, styles.line, state.text)
				])
			)
		]),
		ui.view(host, {style: {...ACROSS, alignItems: 'flex-start', gap: 12, justifyContent: 'space-between'}}, [
			place(host, ui, pass.from, START),
			ui.view(host, {style: {paddingTop: 8}}, [ui.chip(host, {size: 28, symbol: 'airplane'})]),
			place(host, ui, pass.to, END)
		]),
		...tear(host, ui, pass.facts)
	])
}

// The flight's route over its pass, the steps of its day, the connection and the travellers.
function board<H, C, S>(host: H, ui: TripsUi<H, C, S>, screen: TripsScreen, pass: BoardingPass) {
	function rows(items: readonly FlightRow[]) {
		return Array.map(items, item => flightRow(host, ui, screen, item, false))
	}
	function notice() {
		return Boolean.match(pass.toAirport, {onFalse: Array.empty, onTrue: () => travelNotice(host, ui, screen)})
	}
	return [
		ui.headline(host, {line: pass.line, title: pass.title}),
		...ui.posture(
			host,
			[
				passCard(host, ui, pass),
				ui.section(
					host,
					'Steps',
					ui.view(host, {}, [
						figure(host, ui, pass.hero, {block: 14, inline: 16}, pass.note),
						...notice(),
						...rows(pass.steps)
					])
				),
				...present(pass.connection, found => section(host, ui, 'Then', rows([found]))),
				...when(Array.isReadonlyArrayNonEmpty(pass.travellers), () =>
					section(host, ui, 'Travellers', rows(pass.travellers))
				)
			],
			Option.getOrUndefined(
				Option.map(Option.fromUndefinedOr(screen.halfStep), step =>
					figure(host, ui, step.hero, {block: 12, inline: 0}, Option.getOrUndefined(step.line), notice())
				)
			)
		)
	]
}

export function bookingSheet<C>(
	screen: TripsScreen,
	body: SheetOptions<C>['body'],
	actions: NonNullable<SheetOptions<C>['actions']>
): SheetOptions<C> {
	return {
		actions,
		body,
		dismiss: screen.cancel,
		label: 'Paste booking',
		open: screen.pasteOpen,
		pending: screen.pending
	}
}

export function bookingAction(pending: boolean) {
	return Boolean.match(pending, {onFalse: Function.constant('Add booking'), onTrue: Function.constant('Adding…')})
}

function sheet<H, C, S>(host: H, ui: TripsUi<H, C, S>, screen: TripsScreen) {
	if (screen.dialog === undefined) return ui.booking(host, screen)
	const common = {dismiss: screen.dismiss, height: ui.regularSheetHeight, open: true}
	return Dialog.match(screen.dialog, {
		Delete: dialog => {
			const label = `Delete ${dialog.name}?`
			return {
				...common,
				actions: [
					ui.button(host, {disabled: dialog.pending, label: 'Cancel', press: screen.dismiss}),
					ui.button(host, {
						destructive: true,
						disabled: dialog.pending,
						label: Boolean.match(dialog.pending, {
							onFalse: Function.constant('Delete'),
							onTrue: Function.constant('Deleting…')
						}),
						press: screen.confirm
					})
				],
				body: ui.text(host, styles.heading, label),
				label,
				pending: dialog.pending
			} satisfies SheetOptions<C>
		},
		Failure: dialog => {
			const label = 'Couldn’t complete the action'
			return {
				...common,
				body: ui.view(host, {style: {...COLUMN, gap: 8}}, [
					ui.text(host, styles.heading, label),
					ui.paragraph(host, dialog.text, true)
				]),
				label,
				toolbar: {actions: [{id: 'close', label: 'Close', symbol: 'xmark'}], choose: screen.toolbar.choose}
			} satisfies SheetOptions<C>
		}
	})
}

export function Workspace<H, C, S>(host: H, screen: TripsScreen, ui: TripsUi<H, C, S>) {
	const problem = shellProblem(host, ui, screen)
	if (problem !== undefined) return problem
	if (screen.failure !== undefined) return problemScreen(host, ui, {retry: screen.reload, text: screen.failure})
	function detail() {
		if (screen.loading) return undefined
		if (screen.board !== undefined) return board(host, ui, screen, screen.board)
		if (screen.missing) return ui.message(host, 'Flight not loaded', [])
		return undefined
	}
	// With nothing saved the whole screen is one tap to paste a booking.
	function nothing() {
		if (screen.itinerary === undefined || screen.itinerary.coming) return undefined
		if (Array.isReadonlyArrayNonEmpty(screen.itinerary.past)) return undefined
		return ui.empty(host, {line: 'Tap to paste a booking', mark: MARK, press: screen.paste})
	}
	const opened = detail()
	const quiet = nothing()
	return ui.stage(
		host,
		{
			defaultId: screen.defaultId,
			...(opened !== undefined && {detail: opened}),
			detailToolbar: screen.detailToolbar,
			...(quiet !== undefined && {empty: quiet}),
			list: Option.getOrUndefined(
				pipe(
					Option.fromUndefinedOr(screen.itinerary),
					Option.filter(() => quiet === undefined),
					Option.map(
						itinerary => (id: Selection['id'], wide: boolean) => itineraryRows(host, ui, screen, itinerary, wide, id)
					)
				)
			),
			loading: screen.loading,
			mark: MARK,
			name: 'Trips',
			selection: screen.selection,
			sheet: sheet(host, ui, screen),
			stale: Boolean.match(screen.stale, {
				onFalse: Function.constUndefined,
				onTrue: () => ({retry: screen.reload, text: 'Couldn’t refresh flights'})
			}),
			toolbar: screen.toolbar
		} satisfies ListOptions<C>,
		Boolean.match(screen.pasteOpen, {onFalse: () => screen.error, onTrue: Function.constUndefined})
	)
}
