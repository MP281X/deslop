import {Array, Function, Option, Predicate, pipe} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {SLOTS, momentLabel, ticksOf} from '@deslop/components/board'
import type {ToolbarOptions} from '@deslop/components/model'
import {READY} from '@deslop/components/panes'
import type {MirrorBar} from '@deslop/components/slots'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {RowLink} from '@deslop/components/web/menu'
import {BoardState} from '@deslop/components/web/mirror'
import type {MirrorOptions} from '@deslop/components/web/mirror'
import {chartCell, list, row, section} from '@deslop/components/web/split'
import type {ColumnOptions, RowMark} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import type {DeployScreen} from '#app'

import {MACHINE, barsOf, boardOf, cpuLabel, indexOf, memoryBarsOf, memoryLabel, ramLabel} from './screen.ts'
import type {Board} from './screen.ts'

import type {ItemId} from '#inventory/contract.ts'
import {SECTIONS} from '#inventory/screen.ts'
import {itemOwner} from '#inventory/shared.ts'
import {cover} from '#inventory/web.ts'
import type {MachineHistory} from '#metrics/contract.ts'

const MB = 1024

export const HUE = 'var(--design-accent-deploy)'
const ERROR = 'var(--design-error)'
const WARNING = 'var(--design-warning)'

// Colour is for state only: a quiet row has none.
export function colorOf(health: string) {
	if (health === 'error') return ERROR
	if (health === 'warning') return WARNING
	return undefined
}

export type WebHost = Html.H<never>

// The board and what a tap on its chart chose, which both columns draw from.
export type Directory = {readonly board: Option.Option<Board>}
export type Picked = {readonly at: Option.Option<number>; readonly watch: MirrorOptions['watch']}

const boards = new WeakMap<MachineHistory, Board>()

// The history over the range as a board, kept for as long as the history is the one drawn.
export function directoryOf(screen: DeployScreen) {
	return {
		board: pipe(
			screen.machine,
			Option.flatMap(machine => machine.history),
			Option.map(history => {
				const board = boards.get(history) ?? boardOf(history, screen.historyRange)
				boards.set(history, board)
				return board
			})
		)
	} satisfies Directory
}

// The signed-in account's menu: who it is and how to sign out.
export function accountToolbar(screen: DeployScreen) {
	return Option.match(screen.signOutAccount, {
		onNone: () => ({actions: [], choose: screen.choose}),
		onSome: account => {
			const signOut = screen.accountSignOut
			return {
				actions: [
					{
						id: 'options',
						label: 'Deploy controls',
						menu: [
							...(Predicate.isString(account) ? [{disabled: true, id: 'account', label: `@${account}`}] : []),
							{
								disabled: signOut.pending,
								id: 'sign-out',
								label: 'Sign out',
								symbol: 'rectangle.portrait.and.arrow.right'
							}
						],
						symbol: 'ellipsis'
					}
				],
				choose: (el, event, idOf) =>
					signOut.pressWhen(screen.choose(el, event, idOf), event, payload =>
						Option.contains(idOf(payload), 'sign-out')
					)
			} satisfies ToolbarOptions
		}
	})
}

// The row's address, and whether it is the one the detail shows.
function opening(screen: DeployScreen, id: ItemId) {
	const href = screen.href(id)
	const mark: RowMark = Option.isSome(screen.selection.id) ? 'chosen' : 'shown'
	return {
		active: Option.contains(screen.id, id) ? mark : undefined,
		id,
		link:
			href === undefined
				? undefined
				: {href, open: (link: ReturnType<typeof RowLink<never>>) => screen.selection.select(link, ROW_OPEN, id)}
	} as const
}

// The moment a tap chose, else the latest read: every number follows it.
function momentOf(board: Board, picked: Picked) {
	const index = Option.getOrElse(picked.at, () =>
		pipe(board.moments, Array.findLastIndex(Option.isSome), Option.getOrElse(Function.constant(SLOTS - 1)))
	)
	return {index, moment: Option.flatten(Option.fromUndefinedOr(board.moments[index]))}
}

// The chart's state, kept around a column's content: a tap or the arrow keys pick a slot, a second tap returns to the whole range.
function picking(
	h: WebHost,
	key: string,
	screen: DeployScreen,
	board: Board,
	view: (picked: Picked) => View.Content<never>
) {
	return BoardState(h, {
		key,
		props: {first: board.first, range: screen.historyRange},
		view: state =>
			view({at: Option.flatMap(Option.fromUndefinedOr(state.slot), slot => indexOf(board, slot)), watch: state.watch})
	})
}

// Bars over a board's slots under round gridlines, time along the foot.
function boardChart(
	board: Board,
	screen: DeployScreen,
	picked: Picked,
	options: {
		readonly format: (value: number) => string
		readonly height: string
		readonly label: string
		readonly up: readonly MirrorBar[]
	}
) {
	const index = momentOf(board, picked).index
	return {
		down: [],
		grid: options.format,
		height: options.height,
		label: `${options.label}, last ${screen.historyRange}`,
		moment: {index, text: momentLabel(board, screen.historyRange, index)},
		picked: Option.getOrUndefined(picked.at),
		slots: board.moments.length,
		ticks: ticksOf(board, screen.historyRange),
		up: options.up,
		...(picked.watch !== undefined && {watch: picked.watch})
	} satisfies MirrorOptions
}

// A detail's chart, which waits for the board and follows a tap on it.
export function withChart(
	h: WebHost,
	screen: DeployScreen,
	directory: Directory,
	key: string,
	options: {readonly label: string; readonly up: (board: Board) => readonly MirrorBar[]},
	rows: (chart: Option.Option<ReturnType<typeof chartCell<never>>>) => ReturnType<typeof list<never>>
) {
	return Option.match(directory.board, {
		onNone: () => rows(Option.none()),
		onSome: board =>
			picking(h, key, screen, board, picked =>
				rows(
					Option.some(
						chartCell(h, {
							chart: boardChart(board, screen, picked, {
								// The chart's steps never fall under one, so its bars are in MB and the steps read in GB from a gigabyte.
								format: mb => memoryLabel(mb / MB),
								height: 'clamp(160px, 28dvh, 320px)',
								label: options.label,
								up: Array.map(options.up(board), bar => ({...bar, value: bar.value * MB}))
							}),
							total: Option.none()
						})
					)
				)
			)
	})
}

// The list: what needs him, the machine's CPU over the range, then the machine and every service with its memory.
export function home(h: WebHost, screen: DeployScreen, directory: Directory) {
	const needs = Array.filter(screen.list, app => app.item.health === 'error')
	const sections = pipe(
		screen.list,
		Array.filter(app => app.item.health !== 'error'),
		Array.groupBy(app => app.section)
	)
	function rows(picked: Picked) {
		const found = Option.map(directory.board, board => ({board, ...momentOf(board, picked)}))
		function appRow(app: DeployScreen['list'][number], options: {readonly valued: boolean}) {
			// A job reads when it runs next, any other service what it held in the moment.
			const reading = app.job
				? Option.getOrElse(app.trailing, Function.constant('—'))
				: pipe(
						found,
						Option.flatMapNullishOr(entry => Option.getOrUndefined(entry.moment)?.apps[itemOwner(app.item)]),
						Option.match({onNone: Function.constant('—'), onSome: use => memoryLabel(use.memory)})
					)
			return row(h, {
				...opening(screen, app.id),
				color: colorOf(app.item.health),
				mark: cover(h, app.item),
				name: app.title,
				value: options.valued ? reading : undefined
			})
		}
		return [
			Array.isReadonlyArrayNonEmpty(needs) &&
				section(
					h,
					'answer',
					'',
					Array.map(needs, app => appRow(app, {valued: false}))
				),
			...Option.toArray(
				Option.map(found, entry =>
					chartCell(h, {
						chart: boardChart(entry.board, screen, picked, {
							format: cpuLabel,
							height: '140px',
							label: 'Machine CPU',
							up: barsOf(entry.board, Function.constant(HUE), HUE).machine.up
						}),
						total: Option.some({
							unit: Option.match(picked.at, {
								onNone: Function.constant('CPU'),
								onSome: at => `CPU at ${momentLabel(entry.board, screen.historyRange, at)}`
							}),
							value: pipe(
								entry.moment,
								Option.flatMap(read => read.cpu),
								Option.match({onNone: Function.constant('—'), onSome: cpuLabel})
							)
						})
					})
				)
			),
			...Option.toArray(
				Option.map(screen.machine, machine =>
					section(
						h,
						'machine',
						'',
						row(h, {
							...opening(screen, MACHINE),
							mark: LogoTile(h, {symbol: 'desktopcomputer', tint: 'currentColor'}),
							name: machine.name,
							value: pipe(
								found,
								Option.flatMap(entry => Option.flatMap(entry.moment, read => read.memory)),
								Option.match({onNone: Function.constant('—'), onSome: used => ramLabel(used, machine.memoryTotal)})
							)
						})
					)
				)
			),
			...Array.map(SECTIONS, title => {
				const apps = sections[title] ?? []
				return (
					Array.isReadonlyArrayNonEmpty(apps) &&
					section(
						h,
						title,
						title,
						Array.map(apps, app => appRow(app, {valued: true}))
					)
				)
			})
		]
	}
	return Option.match(directory.board, {
		onNone: () => list(h, {key: 'home', rows: rows({at: Option.none(), watch: undefined})}),
		onSome: board => picking(h, 'home', screen, board, picked => list(h, {key: 'home', rows: rows(picked)}))
	})
}

// The machine's page: its memory over the range, its disk and its load.
export function machinePage(h: WebHost, screen: DeployScreen, directory: Directory) {
	return Option.match(screen.machine, {
		onNone: () => ({content: Function.constUndefined, read: {...READY, loading: true}, title: ''}),
		onSome: machine =>
			({
				content: () =>
					withChart(
						h,
						screen,
						directory,
						`detail:${MACHINE}`,
						{label: `${machine.name} memory`, up: board => memoryBarsOf(board, HUE, Option.none())},
						chart =>
							list(h, {
								columns: true,
								key: MACHINE,
								rows: [
									...Option.toArray(chart),
									section(h, 'details', '', [
										row(h, {id: 'memory', name: 'Memory used', value: machine.memory}),
										row(h, {id: 'disk', name: 'Disk used', value: machine.disk}),
										...Option.toArray(
											Option.map(screen.load, value => row(h, {id: 'load', name: 'Load average', value}))
										)
									])
								]
							})
					),
				read: {...READY, loading: Option.isNone(directory.board) && screen.historyLoading},
				title: machine.name
			}) satisfies ColumnOptions<never>
	})
}
