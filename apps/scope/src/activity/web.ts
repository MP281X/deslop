import {Option} from 'effect'

import type {View} from 'effect/ui'

import {momentLabel, ticksOf} from '@deslop/components/board'
import {BoardState} from '@deslop/components/web/mirror'
import type {MirrorOptions} from '@deslop/components/web/mirror'
import type {WebHost} from '@deslop/components/web/page'
import {LogoTile} from '@deslop/components/web/tile'
import {compactCountFormat} from '@deslop/runtime/shared/format'

import type {ScopeScreen} from '#app'

import type {Activity} from './contract.ts'
import {appColor, appTextColor, barsOf, boardOf, indexOf, sourceMark} from './screen.ts'
import type {Board} from './screen.ts'

// The moment a tap chose, and the chart's tap.
export type Picked = {readonly at: Option.Option<number>; readonly watch: MirrorOptions['watch']}

// The board and the bars of an activity read, drawn again only when a new read needs them; each app's bars in its colour in both schemes.
const boards = new WeakMap<Activity, Board>()
const drawings = new WeakMap<Board, ReturnType<typeof barsOf>>()

export function boardOfActivity(activity: Activity) {
	const board: Board = boards.get(activity) ?? boardOf(activity)
	boards.set(activity, board)
	const bars =
		drawings.get(board) ??
		barsOf(board, app => `light-dark(${appColor('light', app, board.apps)}, ${appColor('dark', app, board.apps)})`)
	drawings.set(board, bars)
	return {bars, board}
}

// An app's logo on the neutral tile every row shares, or a terminal glyph in the app's colour.
export function appTile(h: WebHost, app: string, apps: readonly string[]) {
	return LogoTile(h, {
		...Option.match(Option.fromUndefinedOr(sourceMark(app)), {onNone: () => ({}), onSome: source => ({source})}),
		symbol: 'terminal',
		tint: `light-dark(${appTextColor('light', app, apps)}, ${appTextColor('dark', app, apps)})`
	})
}

// The slot a tap chose, kept by the chart's state, around a column's content.
export function picking(
	h: WebHost,
	key: string,
	screen: ScopeScreen,
	board: Board,
	view: (picked: Picked) => View.Content<never>
) {
	return BoardState(h, {
		key,
		props: {first: board.first, range: screen.activityRange},
		view: state =>
			view({at: Option.flatMap(Option.fromUndefinedOr(state.slot), slot => indexOf(board, slot)), watch: state.watch})
	})
}

// Bars over the board's moments under round gridlines, time along the foot; a tap or the arrow keys choose a moment, and a second tap on it the whole range again.
export function boardChart(
	board: Board,
	screen: ScopeScreen,
	picked: Picked,
	options: {
		readonly down?: MirrorOptions['down']
		readonly height: string
		readonly label: string
		readonly up: MirrorOptions['up']
	}
) {
	const index = Option.getOrElse(picked.at, () => board.moments.length - 1)
	return {
		down: options.down ?? [],
		grid: value => compactCountFormat.format(value),
		height: options.height,
		held: screen.activityUnread,
		label: `${options.label}, last ${screen.activityRange}`,
		moment: {index, text: momentLabel(board, screen.activityRange, index)},
		picked: Option.getOrUndefined(picked.at),
		slots: board.moments.length,
		ticks: ticksOf(board, screen.activityRange),
		up: options.up,
		...(picked.watch !== undefined && {watch: picked.watch})
	} satisfies MirrorOptions
}
