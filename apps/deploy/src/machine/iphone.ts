import {Number, Array, Function, Option, Struct, pipe} from 'effect'

import {SLOTS, slotIndex} from '@deslop/components/board'
import {percentOf} from '@deslop/components/format'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState, boardAxis} from '@deslop/components/native/mirror'
import {chartCell, list, row} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {iphonePalettes} from '@deslop/components/tokens'

import type {DeployScreen} from '#app'

import {MACHINE, boardOfHistory, memoryAt, linePoints, cpuAt, readingTime} from './screen.ts'
import type {Board} from './screen.ts'

import type {AppId} from '#inventory/contract.ts'
import {shown} from '#inventory/screen.ts'
import {bytesLabel} from '#metrics/screen.ts'

// What both columns draw from: the history as a board over the range, the label colour, and the scheme.
export type Directory = {
	readonly board: Option.Option<Board>
	readonly lineColor: string
	readonly range: DeployScreen['historyRange']
	readonly theme: Theme
}

export function directoryOf(screen: DeployScreen, theme: Theme) {
	return {
		board: pipe(
			screen.machine,
			Option.flatMap(Struct.get('history')),
			Option.map(history => boardOfHistory(history, screen.historyRange))
		),
		lineColor: iphonePalettes[theme.scheme].healthy,
		range: screen.historyRange,
		theme
	} satisfies Directory
}

export function problemRow(directory: Directory, id: string, problem: Option.Option<string>) {
	return Option.getOrUndefined(
		Option.map(problem, name =>
			row<never>(system, directory.theme, {color: iphonePalettes[directory.theme.scheme].warning, id, name})
		)
	)
}

// What the moment under a finger read, else the latest: every number follows it.
export function momentAt(board: Board, slot: Option.Option<number>) {
	return pipe(
		Option.flatMap(slot, found => slotIndex(board, found)),
		Option.getOrElse(() =>
			pipe(
				board.moments,
				Array.findLastIndex(Option.isSome),
				Option.getOrElse(Function.constant(Number.decrement(SLOTS)))
			)
		),
		index => Option.flatten(Option.fromUndefinedOr(board.moments[index]))
	)
}

// The same selected moment drives the readouts of both lines.
export function withChart(
	h: PhoneHost,
	directory: Directory,
	options: {readonly cpu: string; readonly id: Option.Option<AppId>; readonly key: string},
	rows: (chart: readonly ReturnType<typeof chartCell<never>>[]) => ReturnType<typeof list<never>>
) {
	const board = Option.getOrUndefined(directory.board)
	const axis = Option.map(directory.board, found => boardAxis(found, directory.range))
	const cpu = Option.map(directory.board, found => linePoints(found, directory.lineColor, options.id, cpuAt))
	const disk = Option.map(directory.board, found =>
		linePoints(found, directory.lineColor, options.id, moment => Option.flatMap(moment, Struct.get('storage')))
	)
	const memory = Option.map(directory.board, found => linePoints(found, directory.lineColor, options.id, memoryAt))
	return BoardState(h, {
		key: options.key,
		props: {first: board?.first ?? 0, span: directory.range},
		view: state => {
			const moment = Option.flatMap(directory.board, found => momentAt(found, state.slot))
			const time = readingTime(moment)
			function line(key: string, points: typeof cpu, value: string) {
				const chart = Option.map(axis, found => ({
					label: key,
					...found,
					down: [],
					line: true,
					unit: key === 'CPU' ? ('percent' as const) : ('bytes' as const),
					up: Option.getOrElse(points, Array.empty)
				}))
				return chartCell<never>(system, directory.theme, {
					chart: Option.getOrUndefined(chart),
					key,
					pick: state.pick,
					total: Option.some(Option.isSome(state.slot) ? {unit: `${key} · ${time}`, value} : {unit: '', value: key})
				})
			}
			return rows([
				line('CPU', cpu, Option.isSome(state.slot) ? shown(cpuAt(moment, options.id), percentOf) : options.cpu),
				line('RAM', memory, shown(memoryAt(moment, options.id), bytesLabel)),
				...(Option.isNone(options.id)
					? [line('Disk', disk, shown(Option.flatMap(moment, Struct.get('storage')), bytesLabel))]
					: [])
			])
		}
	})
}

// The machine's CPU and RAM over the range.
export function machinePage(h: PhoneHost, screen: DeployScreen, directory: Directory) {
	return Option.match(screen.machine, {
		onNone: () => ({content: Function.constUndefined, read: screen.inventoryRead, title: ''}),
		onSome: machine =>
			({
				content: () =>
					withChart(h, directory, {cpu: machine.cpu, id: Option.none(), key: `detail:${MACHINE}`}, chart =>
						list<never>(system, {key: MACHINE, rows: [...chart]})
					),
				read: screen.historyRead,
				title: machine.name
			}) satisfies ColumnOptions<never>
	})
}
