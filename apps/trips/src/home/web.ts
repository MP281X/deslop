import {Array, Boolean, Function, Option} from 'effect'

import type {View} from 'effect/ui'

import {systemTextColor} from '@deslop/components/system-colors'
import {Notice} from '@deslop/components/web'
import {BoardCells, BoardNote, BoardPanel} from '@deslop/components/web/board'
import {HardHeader} from '@deslop/components/web/header'

import type {TripsScreen} from '#app'

import {ACCENT, FLIGHTS, MARK, When} from './screen.ts'
import type {Facts, Next} from './screen.ts'

import {TripsRoute, flightRoute} from '#itinerary/contract.ts'
import type {WebHost, WebUi} from '#itinerary/web.ts'

const NONE = '—'
const TINT = `light-dark(${systemTextColor('light', ACCENT)}, ${systemTextColor('dark', ACCENT)})`

// The page's body under its header: the board's plane, scrolling.
function Content(h: WebHost, children: View.Input<never>) {
	return h.div.class('design-board').children(h.div.class('design-board-body').children(children))
}

// The one hard bar every screen carries: the logo opens every flight from the home or a flight, and returns to the home from the list, and the gate, seat and boarding of the leg on show, else the next one, sit beside the range, boarding giving way to the next step on the home.
export function TripsHeader(h: WebHost, screen: TripsScreen, home: boolean, next?: Facts & {step?: Next['step']}) {
	const logo = h.button.attr('type', 'button')
	// Only the home names the next step; every other screen keeps the leg's boarding, or a train's departure.
	const fact = Boolean.match(home, {onFalse: () => next?.boarding, onTrue: () => next?.step ?? next?.boarding})
	return HardHeader(h, {
		figures: [
			{label: next?.gateLabel ?? 'Gate', value: next?.gate ?? NONE},
			{label: 'Seat', value: next?.seat ?? NONE},
			{label: fact?.label ?? 'Boards', value: fact?.value ?? NONE}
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
		toolbar: screen.toolbar,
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

// The day as one row a step, what is done faded and the next one marked, then the legs after it or the past ones as full-width link rows; the header goes above it in the page's frame.
export function TripsHome(h: WebHost, ui: WebUi, screen: TripsScreen) {
	const home = screen.home
	if (home === undefined) {
		return Content(
			h,
			h.progress
				.key('loading')
				.attr('aria-label', 'Loading trips')
				.style({accentColor: TINT, margin: '12px', width: 'calc(100% - 24px)'})
		)
	}
	const upcoming = screen.when === 'upcoming'
	const shown = Boolean.match(upcoming, {onFalse: () => home.past, onTrue: () => home.later})
	return Content(h, [
		...Array.map(
			Option.toArray(
				Boolean.match(screen.local, {
					onFalse: () => Option.liftPredicate('Couldn’t refresh trips', () => screen.stale),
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
		upcoming &&
			home.day !== undefined &&
			BoardPanel(
				h,
				'day',
				h.ol.class('trips-day').children(
					Array.map(home.day, row =>
						h.li
							.key(row.key)
							.style({
								opacity: Boolean.match(row.done, {onFalse: Function.constant('1'), onTrue: Function.constant('0.4')})
							})
							.children(
								ui.row(h, {
									active: row.current,
									href: TripsRoute.print(flightRoute(row.id)),
									item: {id: row.key, line: row.time, title: row.text},
									select: (el, event) => screen.selection.select(el, event, row.id)
								})
							)
					)
				)
			),
		upcoming && home.day === undefined && BoardNote(h, 'upcoming', 'No upcoming trips'),
		!upcoming && Array.isReadonlyArrayEmpty(shown) && BoardNote(h, 'past', 'No past trips'),
		BoardCells(
			h,
			Array.map(shown, row =>
				h.li
					.key(row.id)
					.children(
						ui.row(h, {
							active: false,
							href: TripsRoute.print(flightRoute(row.id)),
							item: {id: row.id, line: `${row.line} · ${row.date}`, title: `${row.route} · ${row.clock}`},
							select: (el, event) => screen.selection.select(el, event, row.id)
						})
					)
			)
		)
	])
}
