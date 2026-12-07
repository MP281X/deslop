import {Array, Filter, Number, Option, Order, Record, Schema, String, pipe} from 'effect'

import {system} from '@deslop/components/native/grouped'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState} from '@deslop/components/native/mirror'
import {chartCell, list, rangeRow, row, section} from '@deslop/components/native/pane'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {compactCountFormat} from '@deslop/runtime/shared/format'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {ScopeScreen} from '#app'

import type {Activity} from '#activity/contract.ts'
import {appTile, boardChart} from '#activity/iphone.ts'
import {appColor, barsOf, boardOf, indexOf} from '#activity/screen.ts'
import type {Board} from '#activity/screen.ts'

// The board and the bars of an activity read, drawn again only when a new read or colour scheme needs them.
const boards = new WeakMap<Activity, Board>()
const drawings = new WeakMap<Board, {readonly key: Scheme; readonly value: ReturnType<typeof barsOf>}>()

export function boardOfActivity(activity: Activity, scheme: Scheme) {
	const board: Board = boards.get(activity) ?? boardOf(activity)
	boards.set(activity, board)
	const saved = drawings.get(board)
	const bars = saved?.key === scheme ? saved.value : barsOf(board, app => appColor(scheme, app, board.apps))
	drawings.set(board, {key: scheme, value: bars})
	return {bars, board}
}

// The home: the operations that failed, the range, the runs over it as one chart, then every other operation of each app with its runs.
export function home(h: PhoneHost, screen: ScopeScreen, scheme: Scheme) {
	const palette = palettes[scheme]
	const apps = pipe(
		screen.apps,
		Array.map(app => app.name),
		Array.sort(Order.String)
	)
	const [failed, calm] = Array.partition(
		screen.operations,
		Filter.fromPredicate(operation => operation.failed)
	)
	const answer = Array.map(failed, operation =>
		row<never>(system, {
			color: palette.error,
			id: operation.item.id,
			mark: appTile(system, scheme, operation.key.app, apps),
			name: operation.item.title,
			value: operation.failures
		})
	)
	const groups = pipe(
		calm,
		Array.groupBy(operation => operation.key.app),
		Record.toEntries
	)
	function rows(chart: Option.Option<ReturnType<typeof chartCell<never>>>) {
		return list<never>(system, {
			key: 'home',
			rows: [
				Array.isReadonlyArrayNonEmpty(answer) && section<never>(system, 'answer', '', answer),
				// The range as the system's segmented control; the toolbar's choice carries it as `range:`.
				rangeRow<never>(system, {
					choose: (el, event, idOf) =>
						screen.toolbar.choose(el, event, payload =>
							pipe(
								idOf(payload),
								Option.filter(Schema.is(TimeFrame)),
								Option.map(id => `range:${id}`)
							)
						),
					ranges: TimeFrame.literals,
					selected: screen.range
				}),
				...Option.toArray(chart),
				...Array.map(groups, group =>
					section<never>(
						system,
						`app:${group[0]}`,
						String.capitalize(group[0]),
						Array.map(group[1], operation =>
							row<never>(system, {id: operation.item.id, name: operation.item.title, value: operation.runs})
						)
					)
				)
			],
			selection: {id: screen.selection.id, select: screen.chosen}
		})
	}
	if (screen.activity === undefined) return rows(Option.none())
	const drawn = boardOfActivity(screen.activity, scheme)
	return BoardState(h, {
		key: 'board',
		props: {first: drawn.board.first, span: Option.some(screen.range)},
		view: state => {
			// The moment a finger is on, else the whole range.
			const runs = pipe(
				Option.fromUndefinedOr(state.slot),
				Option.flatMap(slot => indexOf(drawn.board, slot)),
				Option.match({
					onNone: () => Number.sumAll(Array.map(drawn.board.moments, found => found.runs)),
					onSome: index => drawn.board.moments[index]?.runs ?? 0
				})
			)
			return rows(
				Option.some(
					chartCell<never>(system, {
						chart: boardChart(drawn.board, screen.range, drawn.bars.total),
						pick: state.pick,
						total: Option.some({unit: 'runs', value: compactCountFormat.format(runs)})
					})
				)
			)
		}
	})
}
