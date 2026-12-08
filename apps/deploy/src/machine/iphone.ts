import type {Native} from '@effect/ui-native'

import {Array, Function, Match, Option, pipe} from 'effect'

import {SLOTS, momentLabel, ticksOf} from '@deslop/components/board'
import {system} from '@deslop/components/native/grouped'
import {BoardState} from '@deslop/components/native/mirror'
import type {MirrorOptions} from '@deslop/components/native/mirror'
import {chartCell, list, rangeRow, row, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {LogoTile} from '@deslop/components/native/tile'
import {READY} from '@deslop/components/panes'
import type {MirrorBar} from '@deslop/components/slots'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {DeployScreen} from '#app'

import {MACHINE, barsOf, boardOf, cpuLabel, indexOf, memoryBarsOf, memoryLabel, ramLabel} from './screen.ts'
import type {Board} from './screen.ts'

import {cover} from '#inventory/iphone.ts'
import {SECTIONS} from '#inventory/screen.ts'
import {itemOwner} from '#inventory/shared.ts'
import type {MachineHistory} from '#metrics/contract.ts'

// What both columns draw from: the history as a board over the range, the app's hue, and the scheme.
export type Directory = {
	readonly board: Option.Option<Board>
	readonly hue: string
	readonly range: DeployScreen['historyRange']
	readonly scheme: Scheme
}

const boards = new WeakMap<MachineHistory, Board>()

// The history over the range as a board, kept for as long as the history is the one drawn.
export function directoryOf(screen: DeployScreen, scheme: Scheme) {
	return {
		board: pipe(
			screen.machine,
			Option.flatMap(machine => machine.history),
			Option.map(history => {
				const board = boards.get(history) ?? boardOf(history, screen.historyRange)
				boards.set(history, board)
				return board
			})
		),
		hue: palettes[scheme].accent.deploy,
		range: screen.historyRange,
		scheme
	} satisfies Directory
}

// Bars over a board's slots: time along the foot, and a finger across them names each slot.
function boardChart(board: Board, range: Directory['range'], up: readonly MirrorBar[]) {
	return {
		down: [],
		readouts: Array.makeBy(board.moments.length, index => momentLabel(board, range, index)),
		slots: board.moments.length,
		span: range,
		ticks: Array.filter(ticksOf(board, range), (_tick, index) => index % 2 === 0),
		up
	} satisfies MirrorOptions
}

// The home: what needs him, the range, the machine's CPU over it, then the machine and every service with its memory.
export function home(h: Native.H<never>, screen: DeployScreen, directory: Directory) {
	const scheme = directory.scheme
	const needs = Array.filter(screen.list, app => app.item.health === 'error')
	const sections = pipe(
		screen.list,
		Array.filter(app => app.item.health !== 'error'),
		Array.groupBy(app => app.section)
	)
	return BoardState(h, {
		key: 'board',
		props: {
			first: Option.match(directory.board, {onNone: Function.constant(0), onSome: found => found.first}),
			span: Option.some(directory.range)
		},
		view: state => {
			// What the moment under a finger read, else the latest: every number follows it.
			const moment = Option.flatMap(directory.board, board =>
				pipe(
					Option.fromUndefinedOr(state.slot),
					Option.flatMap(slot => indexOf(board, slot)),
					Option.getOrElse(() =>
						pipe(board.moments, Array.findLastIndex(Option.isSome), Option.getOrElse(Function.constant(SLOTS - 1)))
					),
					index => Option.flatten(Option.fromUndefinedOr(board.moments[index]))
				)
			)
			function appRow(app: DeployScreen['list'][number], options: {readonly valued: boolean}) {
				// A job reads when it runs next, any other service what it held in the moment.
				const reading = app.job
					? Option.getOrElse(app.trailing, Function.constant('—'))
					: pipe(
							moment,
							Option.flatMapNullishOr(found => found.apps[itemOwner(app.item)]),
							Option.match({onNone: Function.constant('—'), onSome: use => memoryLabel(use.memory)})
						)
				return row<never>(system, {
					color: pipe(
						Match.value(app.item.health),
						Match.when('error', Function.constant(palettes[scheme].error)),
						Match.when('warning', Function.constant(palettes[scheme].warning)),
						Match.orElse(Function.constant(undefined))
					),
					id: app.id,
					mark: cover(scheme, app.item),
					name: app.title,
					value: options.valued ? reading : undefined
				})
			}
			return list<never>(system, {
				key: 'home',
				rows: [
					Array.isReadonlyArrayNonEmpty(needs) &&
						section<never>(
							system,
							'answer',
							'',
							Array.map(needs, app => appRow(app, {valued: false}))
						),
					rangeRow(system, {choose: screen.choose, ranges: TimeFrame.literals, selected: screen.range}),
					...Option.toArray(
						Option.map(directory.board, board =>
							chartCell<never>(system, {
								chart: boardChart(
									board,
									directory.range,
									barsOf(board, Function.constant(directory.hue), directory.hue).machine.up
								),
								pick: state.pick,
								total: Option.some({
									unit: 'CPU',
									value: pipe(
										moment,
										Option.flatMap(found => found.cpu),
										Option.match({onNone: Function.constant('—'), onSome: cpuLabel})
									)
								})
							})
						)
					),
					...Option.toArray(
						Option.map(screen.machine, machine =>
							section<never>(
								system,
								'machine',
								'',
								row<never>(system, {
									id: MACHINE,
									mark: LogoTile<never>(system, {scheme, symbol: 'cpu', tint: palettes[scheme].secondary}),
									name: machine.name,
									value: pipe(
										moment,
										Option.flatMap(found => found.memory),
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
							section<never>(
								system,
								title,
								title,
								Array.map(apps, app => appRow(app, {valued: true}))
							)
						)
					})
				],
				selection: {id: screen.selection.id, select: screen.chosen}
			})
		}
	})
}

// A detail's list under its chart, which waits for the board and lets a finger across it name each moment.
export function withChart(
	h: Native.H<never>,
	directory: Directory,
	key: string,
	up: (board: Board) => readonly MirrorBar[],
	rows: (chart: Option.Option<ReturnType<typeof chartCell<never>>>) => ReturnType<typeof list<never>>
) {
	return Option.match(directory.board, {
		onNone: () => rows(Option.none()),
		onSome: board =>
			BoardState(h, {
				key,
				props: {first: board.first, span: Option.some(directory.range)},
				view: state =>
					rows(
						Option.some(
							chartCell<never>(system, {
								chart: boardChart(board, directory.range, up(board)),
								height: 110,
								pick: state.pick,
								total: Option.none()
							})
						)
					)
			})
	})
}

// The machine's page: its memory over the range, its disk and its load.
export function machinePage(h: Native.H<never>, screen: DeployScreen, directory: Directory) {
	return Option.match(screen.machine, {
		onNone: () => ({content: Function.constUndefined, read: {...READY, loading: true}, title: ''}),
		onSome: machine =>
			({
				content: () =>
					withChart(
						h,
						directory,
						`detail:${MACHINE}`,
						board => memoryBarsOf(board, directory.hue, Option.none()),
						chart =>
							list<never>(system, {
								key: MACHINE,
								rows: [
									...Option.toArray(chart),
									section<never>(system, 'details', '', [
										row<never>(system, {id: 'memory', name: 'Memory used', value: machine.memory}),
										row<never>(system, {id: 'disk', name: 'Disk used', value: machine.disk}),
										...Option.toArray(
											Option.map(screen.load, value => row<never>(system, {id: 'load', name: 'Load average', value}))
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
