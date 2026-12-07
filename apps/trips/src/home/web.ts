import {Array, Function, Option, pipe} from 'effect'

import type {View} from 'effect/ui'

import {colors} from '@deslop/components/styles'
import {systemTextColor} from '@deslop/components/system-colors'
import {FIGURES} from '@deslop/components/web'
import {BoardCells, BoardNote, BoardPanel} from '@deslop/components/web/board'
import {Notice} from '@deslop/components/web/controls'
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
export function TripsHeader(
	h: WebHost,
	screen: TripsScreen,
	options: {home: boolean},
	next: Option.Option<Facts & {readonly step: Next['step']}>
) {
	const logo = h.button.attr('type', 'button')
	// Only the home names the next step; every other screen keeps the leg's boarding, or a train's departure.
	const fact = Option.map(next, found => (options.home ? found.step : found.boarding))
	return HardHeader(h, {
		figures: [
			{
				label: pipe(
					next,
					Option.map(found => found.gateLabel),
					Option.getOrElse(Function.constant('Gate'))
				),
				value: pipe(
					next,
					Option.flatMap(found => Option.fromUndefinedOr(found.gate)),
					Option.getOrElse(Function.constant(NONE))
				)
			},
			{
				label: 'Seat',
				value: pipe(
					next,
					Option.flatMap(found => Option.fromUndefinedOr(found.seat)),
					Option.getOrElse(Function.constant(NONE))
				)
			},
			{
				label: pipe(
					fact,
					Option.map(found => found.label),
					Option.getOrElse(Function.constant('Boards'))
				),
				value: pipe(
					fact,
					Option.map(found => found.value),
					Option.getOrElse(Function.constant(NONE))
				)
			}
		],
		leading: screen.toolbar
			.choose(logo, 'click', Function.constant(Option.some(FLIGHTS)))
			.attr('aria-label', options.home || Option.isSome(screen.selection.id) ? 'All flights' : 'Overview')
			.children(h.img.attrs({alt: '', src: MARK}), h.span.children('Trips')),
		returnsHome: !options.home && Option.isNone(screen.selection.id),
		toolbar: screen.toolbar,
		...(options.home
			? {
					range: {
						choose: screen.toolbar.choose,
						items: Array.map(When.literals, when => ({
							checked: when === screen.when,
							id: when,
							label: when === 'upcoming' ? 'Upcoming' : 'Past'
						})),
						label: 'Flights'
					}
				}
			: {})
	})
}

// Half of the day's line inside a step's row, dashed on the ground and solid while moving.
function Segment(h: WebHost, kind: DayRow['above'], top: string) {
	if (kind === undefined) return undefined
	return h.span.style({
		background:
			kind === 'moving'
				? colors.secondary
				: `repeating-linear-gradient(${colors.secondary} 0 3px, transparent 3px 6px)`,
		height: '50%',
		insetBlockStart: top,
		insetInlineStart: '7px',
		position: 'absolute',
		width: kind === 'moving' ? '2px' : '1.5px'
	})
}

function homeBoard(h: WebHost, ui: WebUi, screen: TripsScreen, home: Home) {
	const upcoming = screen.when === 'upcoming'
	const shown = upcoming ? home.later : home.past
	return Content(h, [
		...Array.map(
			Option.toArray(
				screen.local
					? Option.some('Last known board · Not current')
					: Option.liftPredicate('Couldn’t refresh trips', () => screen.stale)
			),
			text => Notice(h, text, screen.local || screen.stale ? Option.some(screen.reload) : Option.none())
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
									.select(RowLink(h, Option.fromUndefinedOr(TripsRoute.print(flightRoute(row.id)))), ROW_OPEN, row.id)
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
											.style({...FIGURES, color: colors.secondary, opacity: row.done ? '0.4' : '1'})
											.children(row.time),
										h.span
											.attr('aria-hidden', 'true')
											.style({alignSelf: 'stretch', position: 'relative'})
											.children(
												Segment(h, row.above, '0'),
												Segment(h, row.below, '50%'),
												h.span.style({
													backgroundColor: row.done ? colors.secondary : colors.canvas,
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
												fontWeight: row.current ? '700' : '400',
												opacity: row.done ? '0.4' : '1',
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
							item: {
								id: row.id,
								line: `${row.line} · ${row.date}`,
								overline: Option.none(),
								problem: Option.none(),
								summary: Option.none(),
								title: `${row.route} · ${row.clock}`,
								trailing: Option.none()
							},
							select: (el, event) => screen.selection.select(el, event, row.id)
						})
					)
			)
		)
	])
}

// The day as one row a step on its line, then the legs after it or the past ones as full-width link rows; the header goes above it in the page's frame.
export function TripsHome(h: WebHost, ui: WebUi, screen: TripsScreen) {
	return Option.match(screen.home, {
		onNone: () =>
			Content(
				h,
				h.progress
					.key('loading')
					.attr('aria-label', 'Loading trips')
					.style({accentColor: TINT, margin: '12px', width: 'calc(100% - 24px)'})
			),
		onSome: home => homeBoard(h, ui, screen, home)
	})
}
