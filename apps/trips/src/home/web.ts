import {Array, Boolean, Function, Option} from 'effect'

import type {View} from 'effect/ui'

import {systemTextColor} from '@deslop/components/system-colors'
import {Notice} from '@deslop/components/web'
import {FlightArc} from '@deslop/components/web/arc'
import {BoardCells, BoardNote, BoardPanel} from '@deslop/components/web/board'
import {HardHeader} from '@deslop/components/web/header'
import {LogoTile} from '@deslop/components/web/tile'

import type {TripsScreen} from '#app'

import {ACCENT, FLIGHTS, MARK, When} from './screen.ts'
import type {Next} from './screen.ts'

import {TripsRoute, flightRoute} from '#itinerary/contract.ts'
import type {WebHost, WebUi} from '#itinerary/web.ts'

const NONE = '—'
// The arc's link shows only the arc.
const PLAIN = {color: 'inherit', cursor: 'pointer', display: 'block', textDecoration: 'none', width: '100%'}
const TINT = `light-dark(${systemTextColor('light', ACCENT)}, ${systemTextColor('dark', ACCENT)})`

// The page's body under its header: the board's plane, scrolling.
function Content(h: WebHost, children: View.Input<never>) {
	return h.div.class('design-board').children(h.div.class('design-board-body').children(children))
}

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

// The next flight with its route as an arc, then the flights after it or the past ones as full-width link rows; the header goes above it in the page's frame.
export function TripsHome(h: WebHost, ui: WebUi, screen: TripsScreen) {
	const home = screen.home
	if (home === undefined) {
		return Content(
			h,
			h.progress
				.key('loading')
				.attr('aria-label', 'Loading flights')
				.style({accentColor: TINT, margin: '12px', width: 'calc(100% - 24px)'})
		)
	}
	const shown = Boolean.match(screen.when === 'upcoming', {onFalse: () => home.past, onTrue: () => home.later})
	return Content(h, [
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
				screen
					.follow(h.a.attr('href', TripsRoute.print(flightRoute(home.next.id))).style(PLAIN), 'click', home.next.id)
					.attr('aria-label', `${home.next.departure.code} to ${home.next.arrival.code}, ${home.next.label}`)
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
				h.li
					.key(row.id)
					.children(
						ui.row(h, {
							active: false,
							cover: LogoTile(h, {symbol: 'airplane', tint: TINT}),
							href: TripsRoute.print(flightRoute(row.id)),
							item: {id: row.id, line: `${row.when} · ${row.flight}`, title: row.route},
							select: (el, event) => screen.selection.select(el, event, row.id),
							trailing: h.span.style({color: TINT, fontWeight: '700'}).children(row.left)
						})
					)
			),
			!screen.local &&
				h.li
					.key('add')
					.children(
						ui.row(h, {
							active: false,
							cover: LogoTile(h, {symbol: 'plus', tint: TINT}),
							item: {id: 'add', line: 'Paste text or add an image or PDF', title: 'Add booking'},
							select: (el, event) => screen.paste(el, event)
						})
					)
		])
	])
}
