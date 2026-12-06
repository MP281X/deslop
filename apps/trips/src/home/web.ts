import {Array, Boolean, Function, Option} from 'effect'

import type {View} from 'effect/ui'

import {colors} from '@deslop/components/styles'
import {systemTextColor} from '@deslop/components/system-colors'
import {FIGURES, Notice} from '@deslop/components/web'
import {BoardCells, BoardNote, BoardPanel} from '@deslop/components/web/board'
import {HardHeader} from '@deslop/components/web/header'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'

import type {TripsScreen} from '#app'

import {ACCENT, FLIGHTS, MARK, When} from './screen.ts'
import type {Facts, Home, Next} from './screen.ts'

import {TripsRoute, flightRoute} from '#itinerary/contract.ts'
import type {WebHost, WebUi} from '#itinerary/web.ts'

const NONE = '—'
const TINT = `light-dark(${systemTextColor('light', ACCENT)}, ${systemTextColor('dark', ACCENT)})`

type DayRow = NonNullable<Home['day']>[number]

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

// Half of the day's line inside a step's row, dashed on the ground and solid while moving.
function Segment(h: WebHost, kind: DayRow['above'], top: string) {
	if (kind === undefined) return undefined
	return h.span.style({
		background: Boolean.match(kind === 'moving', {
			onFalse: () => `repeating-linear-gradient(${colors.secondary} 0 3px, transparent 3px 6px)`,
			onTrue: Function.constant(colors.secondary)
		}),
		height: '50%',
		insetBlockStart: top,
		insetInlineStart: '7px',
		position: 'absolute',
		width: Boolean.match(kind === 'moving', {onFalse: Function.constant('1.5px'), onTrue: Function.constant('2px')})
	})
}

// The day as one row a step on its line, then the legs after it or the past ones as full-width link rows; the header goes above it in the page's frame.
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
				h.ol
					.style({listStyle: 'none', margin: '0', padding: '8px 0'})
					// One step a row: its time, its place on the day's line and what happens, the steps done faded and the next one bold, now a dot on the line.
					.children(
						Array.map(home.day, row =>
							h.li.key(row.key).children(
								screen.selection
									.select(RowLink(h, TripsRoute.print(flightRoute(row.id))), ROW_OPEN, row.id)
									.style({
										alignItems: 'center',
										color: colors.ink,
										columnGap: '12px',
										display: 'grid',
										fontSize: '13px',
										gridTemplateColumns: '44px 16px minmax(0, 1fr)',
										height: '32px',
										paddingInline: '12px',
										textDecoration: 'none'
									})
									.children(
										h.span
											.style({
												...FIGURES,
												color: colors.secondary,
												opacity: Boolean.match(row.done, {
													onFalse: Function.constant('1'),
													onTrue: Function.constant('0.4')
												})
											})
											.children(row.time),
										h.span
											.attr('aria-hidden', 'true')
											.style({alignSelf: 'stretch', position: 'relative'})
											.children(
												Segment(h, row.above, '0'),
												Segment(h, row.below, '50%'),
												h.span.style({
													backgroundColor: Boolean.match(row.done, {
														onFalse: Function.constant(colors.canvas),
														onTrue: Function.constant(colors.secondary)
													}),
													border: `1.5px solid ${colors.secondary}`,
													borderRadius: '50%',
													boxSizing: 'border-box',
													height: '8px',
													insetBlockStart: 'calc(50% - 4px)',
													insetInlineStart: '4px',
													position: 'absolute',
													width: '8px'
												}),
												row.now !== undefined &&
													h.span.style({
														backgroundColor: colors.ink,
														borderRadius: '50%',
														height: '8px',
														insetBlockStart: `calc(${row.now * 100}% - 4px)`,
														insetInlineStart: '4px',
														position: 'absolute',
														width: '8px'
													})
											),
										h.span
											.style({
												fontWeight: Boolean.match(row.current, {
													onFalse: Function.constant('400'),
													onTrue: Function.constant('700')
												}),
												opacity: Boolean.match(row.done, {
													onFalse: Function.constant('1'),
													onTrue: Function.constant('0.4')
												}),
												overflow: 'hidden',
												textOverflow: 'ellipsis',
												whiteSpace: 'nowrap'
											})
											.children(row.text)
									)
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
