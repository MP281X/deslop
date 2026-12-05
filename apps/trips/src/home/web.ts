import {Array, Boolean, Function, Option} from 'effect'

import {systemTextColor} from '@deslop/components/system-colors'
import {Notice} from '@deslop/components/web'
import {FlightArc} from '@deslop/components/web/arc'
import {BoardCell, BoardCells, BoardNote, BoardPage, BoardPanel} from '@deslop/components/web/board'
import {HardHeader} from '@deslop/components/web/header'
import {LogoTile} from '@deslop/components/web/tile'

import type {TripsScreen} from '#app'

import {ACCENT, FLIGHTS, MARK, When} from './screen.ts'
import type {Next} from './screen.ts'

import type {WebHost} from '#itinerary/web.ts'

const NONE = '—'
// The arc's button shows only the arc.
const PLAIN = {
	background: 'transparent',
	border: 'none',
	color: 'inherit',
	cursor: 'pointer',
	display: 'block',
	font: 'inherit',
	padding: '0',
	textAlign: 'inherit',
	width: '100%'
}
const TINT = `light-dark(${systemTextColor('light', ACCENT)}, ${systemTextColor('dark', ACCENT)})`

// The one hard bar every screen carries: the logo opens every flight from the home or a flight, and returns to the home from the list, and the next flight's gate, seat and boarding sit beside the range, boarding giving way to the next step on the home.
export function TripsHeader(h: WebHost, screen: TripsScreen, home: boolean, next?: Next) {
	const logo = h.button.attr('type', 'button')
	// Only the home names the next step; every other screen keeps boarding.
	const fact = Boolean.match(home, {
		onFalse: () => ({label: 'Boards', value: next?.boarding}),
		onTrue: () => ({label: next?.step.label ?? 'Boards', value: next?.step.value})
	})
	return HardHeader(h, {
		figures: [
			{label: 'Gate', value: next?.gate ?? NONE},
			{label: 'Seat', value: next?.seat ?? NONE},
			{label: fact.label, value: fact.value ?? NONE}
		],
		leading: screen.toolbar
			.choose(logo, 'click', Function.constant(FLIGHTS))
			.attr(
				'aria-label',
				Boolean.match(home || screen.selection.id !== undefined, {
					onFalse: Function.constant('Overview'),
					onTrue: Function.constant('All flights')
				})
			)
			.children(h.img.attrs({alt: '', src: MARK}), h.span.children('Trips')),
		returnsHome: !home && screen.selection.id === undefined,
		...Boolean.match(home, {
			onFalse: Function.constant({}),
			onTrue: () => ({
				range: {
					choose: screen.toolbar.choose,
					items: Array.map(When.literals, when => ({
						checked: when === screen.when,
						id: when,
						label: Boolean.match(when === 'upcoming', {
							onFalse: Function.constant('Past'),
							onTrue: Function.constant('Upcoming')
						})
					})),
					label: 'Flights'
				}
			})
		})
	})
}

// The next flight with its route as an arc, then the flights after it or the past ones in a ruled grid.
export function TripsHome(h: WebHost, screen: TripsScreen) {
	const home = screen.home
	if (home === undefined) {
		return BoardPage(h, TripsHeader(h, screen, true), BoardNote(h, 'loading', 'Loading…'))
	}
	const shown = Boolean.match(screen.when === 'upcoming', {onFalse: () => home.past, onTrue: () => home.later})
	return BoardPage(h, TripsHeader(h, screen, true, home.next), [
		...Array.map(
			Option.toArray(
				Boolean.match(screen.local, {
					onFalse: () => Option.liftPredicate('Couldn’t refresh flights', () => screen.stale),
					onTrue: Function.constant(Option.some('Last known board · Not current'))
				})
			),
			text =>
				Notice(
					h,
					text,
					Boolean.match(screen.local || screen.stale, {onFalse: Function.constUndefined, onTrue: () => screen.reload})
				)
		),
		screen.when === 'upcoming' &&
			home.next !== undefined &&
			BoardPanel(
				h,
				'next',
				screen.selection
					.select(h.button.attr('type', 'button').style(PLAIN), 'click', home.next.id)
					.attr('title', `${home.next.departure.code} → ${home.next.arrival.code}`)
					.children(
						FlightArc(h, {
							arrival: home.next.arrival,
							departure: home.next.departure,
							label: home.next.label,
							progress: home.next.progress
						})
					)
			),
		screen.when === 'upcoming' && home.next === undefined && BoardNote(h, 'upcoming', 'No upcoming flights'),
		screen.when === 'past' && Array.isReadonlyArrayEmpty(shown) && BoardNote(h, 'past', 'No past flights'),
		BoardCells(h, [
			...Array.map(shown, row =>
				BoardCell(h, {
					figures: [
						h.b.key('left').style({'--tint': TINT}).children(row.left),
						h.span.key('flight').children(`${row.when} · ${row.flight}`)
					],
					key: row.id,
					name: screen.selection
						.select(h.button.attr('type', 'button'), 'click', row.id)
						.attr('title', row.route)
						.children(row.route),
					tile: LogoTile(h, {symbol: 'airplane', tint: TINT})
				})
			),
			!screen.local &&
				BoardCell(h, {
					figures: h.span.key('line').children('Paste text or add an image or PDF'),
					key: 'add',
					name: screen.paste(h.button.attr('type', 'button').disabled(screen.pending), 'click').children('Add booking'),
					tile: LogoTile(h, {symbol: 'plus', tint: TINT})
				})
		])
	])
}
