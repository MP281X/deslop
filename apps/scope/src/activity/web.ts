import {Array, Function, Option, pipe} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import type {ToolbarOptions} from '@deslop/components/model'
import {BoardCell, BoardCells, BoardNote, BoardPage, BoardPanel} from '@deslop/components/web/board'
import {Notice} from '@deslop/components/web/controls'
import {HardHeader} from '@deslop/components/web/header'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import {BoardState, MirrorChart} from '@deslop/components/web/mirror'
import {LogoTile} from '@deslop/components/web/tile'
import {compactCountFormat} from '@deslop/runtime/shared/format'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {ScopeScreen} from '#app'

import type {Activity} from './contract.ts'
import {
	appColor,
	appTextColor,
	barsOf,
	boardOf,
	figureText,
	figuresAt,
	indexOf,
	latencyLabel,
	momentLabel,
	quiet,
	rowsAt,
	ticksOf
} from './screen.ts'
import type {Board} from './screen.ts'

import {MARKS, sourceMark} from '#activity/screen.ts'

const NONE = [
	{label: 'At', value: '—'},
	{label: 'Runs', value: '—'},
	{label: 'Failed', value: '—'},
	{label: 'Rate', value: '—'}
]

const boards = new WeakMap<Activity, Board>()

// The header every screen keeps: the logo opens every operation, the figures name the moment they read, the busiest at first, and the cells the screen holds come from its list.
export function ScopeHeader<M>(
	h: Html.H<M>,
	screen: ScopeScreen,
	figures: readonly {label: string; value: string}[],
	cells: {
		readonly filters?: View.Input<M>
		readonly search?: View.Input<M>
		readonly toggle?: View.Input<M>
		readonly toolbar?: ToolbarOptions | undefined
	} = {}
) {
	return HardHeader(h, {
		...cells,
		figures,
		leading: screen.toolbar
			.choose(h.button.attr('type', 'button'), 'click', () => Option.some('operations'))
			.attr('aria-label', 'All operations')
			.children(h.img.attrs({alt: '', src: MARKS.scope}), h.span.children('Scope')),
		range: {
			choose: screen.toolbar.choose,
			items: Array.map(TimeFrame.literals, frame => ({
				checked: frame === screen.range,
				id: `range:${frame}`,
				label: frame
			})),
			label: 'Range'
		},
		// The range is the header's glyph cells.
		toolbar: pipe(
			Option.fromUndefinedOr(cells.toolbar ?? screen.toolbar),
			Option.map(toolbar => ({
				...toolbar,
				actions: Array.filter(toolbar.actions, action => action.symbol !== 'clock')
			})),
			Option.getOrUndefined
		)
	})
}

// The busiest moment's figures, as the home first shows them, for the screens that keep its header.
export function scopeFigures(screen: ScopeScreen) {
	return Option.match(Option.fromUndefinedOr(screen.activity), {
		onNone: Function.constant(NONE),
		onSome: activity => {
			const board = boards.get(activity) ?? boardOf(activity)
			boards.set(activity, board)
			const figures = figuresAt(board, board.peak)
			return [
				{
					label: 'At',
					value: figureText(momentLabel(board, screen.activityRange, board.peak), {unread: screen.activityUnread})
				},
				{label: 'Runs', value: figureText(figures.runs, {unread: screen.activityUnread})},
				{label: 'Failed', value: figureText(figures.failed, {unread: screen.activityUnread})},
				{label: 'Rate', value: figureText(figures.rate, {unread: screen.activityUnread})}
			]
		}
	})
}

// What the apps did in the range: the runs and failures of every app over time, then the busiest operations in a ruled grid.
export function ScopeHome<M>(h: Html.H<M>, screen: ScopeScreen) {
	if (screen.activity === undefined) {
		return BoardPage(
			h,
			ScopeHeader(h, screen, NONE),
			screen.activityLoading
				? BoardNote(h, 'loading', 'Loading…')
				: Notice(h, screen.activityStatus ?? 'No activity', Option.some(screen.retry))
		)
	}
	// A board's bars depend only on its readings, so a tap redraws the figures and leaves the charts as they were.
	const board = boards.get(screen.activity) ?? boardOf(screen.activity)
	boards.set(screen.activity, board)
	// The bars are drawn in each app's system colour, the figures and logos in its accessible variant.
	const chart = barsOf(
		board,
		app => `light-dark(${appColor('light', app, board.apps)}, ${appColor('dark', app, board.apps)})`
	)
	const ticks = ticksOf(board, screen.activityRange)
	const unread = screen.activityUnread
	return BoardState(h, {
		props: {first: board.first, range: screen.activityRange},
		view: state => {
			const index = pipe(
				Option.fromUndefinedOr(state.slot),
				Option.filter(() => !unread),
				Option.flatMap(slot => indexOf(board, slot)),
				Option.getOrElse(() => board.peak)
			)
			const figures = figuresAt(board, index)
			return BoardPage(
				h,
				ScopeHeader(h, screen, [
					{label: 'At', value: figureText(momentLabel(board, screen.activityRange, index), {unread})},
					{label: 'Runs', value: figureText(figures.runs, {unread})},
					{label: 'Failed', value: figureText(figures.failed, {unread})},
					{label: 'Rate', value: figureText(figures.rate, {unread})}
				]),
				[
					screen.activityStatus !== undefined && Notice(h, screen.activityStatus, Option.some(screen.retry)),
					BoardPanel(
						h,
						'activity',
						MirrorChart(h, {
							down: chart.total.down,
							height: 'clamp(200px, 30dvh, 520px)',
							held: unread,
							label: `Runs and failures by app, last ${screen.activityRange}`,
							...(!unread && {
								moment: {
									index,
									text: `${momentLabel(board, screen.activityRange, index)}: Runs ${figures.runs}, Failed ${figures.failed}, Rate ${figures.rate}`
								}
							}),
							scale: {
								down: {name: 'FAILED', scale: figureText(compactCountFormat.format(chart.failuresPeak), {unread})},
								up: {name: 'RUNS', scale: figureText(compactCountFormat.format(chart.runsPeak), {unread})}
							},
							slots: board.moments.length,
							ticks,
							up: chart.total.up,
							...(!unread && {watch: state.watch})
						})
					),
					quiet(board) && !unread && BoardNote(h, 'quiet', `No runs in the last ${screen.activityRange}`),
					BoardCells(
						h,
						Array.map(rowsAt(board, index), row => {
							const drawn = chart.rows[row.at]
							const color = `light-dark(${appTextColor('light', row.app, board.apps)}, ${appTextColor('dark', row.app, board.apps)})`
							const operation = {app: row.app, name: row.name, runtime: row.runtime}
							return BoardCell(h, {
								chart: MirrorChart(h, {
									down: drawn?.down ?? [],
									height: '48px',
									held: unread,
									label: `${row.name} runs and failures`,
									slots: board.moments.length,
									ticks: [],
									up: drawn?.up ?? [],
									watch: state.watch
								}),
								figures: [
									h.b
										.key('runs')
										.style({'--tint': color})
										.children(figureText(compactCountFormat.format(row.runs), {unread})),
									h.span.key('latency').children(figureText(latencyLabel(row), {unread}))
								],
								key: `${row.app}:${row.runtime}:${row.name}`,
								name: screen
									.openOperation(
										RowLink(h, Option.fromUndefinedOr(screen.links.operation(operation))),
										ROW_OPEN,
										operation
									)
									.attr('title', `${row.name} · ${row.app}`)
									.children(row.name),
								tile: LogoTile(h, {
									...Option.match(Option.fromUndefinedOr(sourceMark(row.app)), {
										onNone: () => ({}),
										onSome: source => ({source})
									}),
									pixel: true,
									symbol: 'terminal',
									tint: color
								})
							})
						})
					)
				]
			)
		}
	})
}
