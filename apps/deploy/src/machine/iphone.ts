import {Number, Array, Function, Option, Struct, pipe} from 'effect'

import {SLOTS, slotIndex} from '@deslop/components/board'
import {percentOf} from '@deslop/components/format'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState, boardAxis} from '@deslop/components/native/mirror'
import {chartCell, list, row, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {iphonePalettes} from '@deslop/components/tokens'

import type {DeployScreen} from '#app'
import {HOUR} from '#reads'

import {MACHINE, boardOfHistory, dayLabel, memoryAt, linePoints, cpuAt, readingTime} from './screen.ts'
import type {Board} from './screen.ts'

import type {AppId} from '#inventory/contract.ts'
import {shown} from '#inventory/screen.ts'
import {bytesLabel} from '#metrics/screen.ts'

// What both columns draw from: the hour's history as a board, the ten days behind it, the label colour, and the scheme.
export type Directory = {
	readonly board: Option.Option<Board>
	readonly context: {readonly board: Option.Option<Board>; readonly state: DeployScreen['context']['state']}
	readonly lineColor: string
	readonly theme: Theme
}

export function directoryOf(screen: DeployScreen, theme: Theme) {
	return {
		board: pipe(
			screen.machine,
			Option.flatMap(Struct.get('history')),
			Option.map(history => boardOfHistory(history, 'hour'))
		),
		context: {
			board: Option.map(screen.context.history, history => boardOfHistory(history, 'days')),
			state: screen.context.state
		},
		lineColor: iphonePalettes[theme.scheme].healthy,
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

export type Cells = readonly (ReturnType<typeof chartCell<never>> | ReturnType<typeof section<never>>)[]

// The ten days behind the hour, for the machine or one app, dated along the foot, with a finger of their own. Pending, failed and empty each say so under the heading.
function contextCells(
	h: PhoneHost,
	directory: Directory,
	id: Option.Option<AppId>,
	rows: (cells: Cells) => ReturnType<typeof list<never>>
) {
	const palette = iphonePalettes[directory.theme.scheme]
	function note(text: string, color: string) {
		return rows([
			section<never>(
				system,
				'context',
				'Last 10 days',
				row<never>(system, directory.theme, {color, id: 'context-note', name: text})
			)
		])
	}
	if (directory.context.state === 'pending') return note('Reading…', palette.ink2)
	return Option.match(directory.context.board, {
		onNone: () => note('Couldn’t read 10 days', palette.warning),
		onSome: board => {
			const cpu = linePoints(board, directory.lineColor, id, cpuAt)
			const memory = linePoints(board, directory.lineColor, id, memoryAt)
			if (Array.isArrayEmpty(cpu) && Array.isArrayEmpty(memory)) return note('No readings in 10 days', palette.ink2)
			const last = Number.decrement(board.moments.length)
			const axis = {
				readouts: Array.makeBy(board.moments.length, index => dayLabel(board, index)),
				slots: board.moments.length,
				span: 'days',
				ticks: Array.map([0, Number.round(last / 2, 0), last], x => ({label: dayLabel(board, x), x}))
			}
			return BoardState(h, {
				key: 'context',
				props: {first: board.first, span: 'days'},
				view: state => {
					const moment = momentAt(board, state.slot)
					const picked = Option.flatMap(state.slot, slot => slotIndex(board, slot))
					function cell(key: string, points: typeof cpu, value: string) {
						return chartCell<never>(system, directory.theme, {
							chart: {...axis, down: [], label: key, line: true, unit: key === 'CPU' ? 'percent' : 'bytes', up: points},
							key: `context-${key}`,
							pick: state.pick,
							total: Option.some(
								Option.match(picked, {
									onNone: () => ({unit: '10 days', value: key}),
									onSome: index => ({unit: `${key} · ${dayLabel(board, index)}`, value})
								})
							)
						})
					}
					return rows([
						cell('CPU', cpu, shown(cpuAt(moment, id), percentOf)),
						cell('RAM', memory, shown(memoryAt(moment, id), bytesLabel))
					])
				}
			})
		}
	})
}

// The same selected moment drives the readouts of both lines; the ten days follow with their own.
export function withChart(
	h: PhoneHost,
	directory: Directory,
	options: {readonly cpu: string; readonly id: Option.Option<AppId>; readonly key: string},
	rows: (chart: Cells) => ReturnType<typeof list<never>>
) {
	const board = Option.getOrUndefined(directory.board)
	const axis = Option.map(directory.board, found => boardAxis(found, HOUR))
	const cpu = Option.map(directory.board, found => linePoints(found, directory.lineColor, options.id, cpuAt))
	const disk = Option.map(directory.board, found =>
		linePoints(found, directory.lineColor, options.id, moment => Option.flatMap(moment, Struct.get('storage')))
	)
	const memory = Option.map(directory.board, found => linePoints(found, directory.lineColor, options.id, memoryAt))
	return BoardState(h, {
		key: options.key,
		props: {first: board?.first ?? 0, span: HOUR},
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
			const hour = [
				line('CPU', cpu, Option.isSome(state.slot) ? shown(cpuAt(moment, options.id), percentOf) : options.cpu),
				line('RAM', memory, shown(memoryAt(moment, options.id), bytesLabel)),
				...(Option.isNone(options.id)
					? [line('Disk', disk, shown(Option.flatMap(moment, Struct.get('storage')), bytesLabel))]
					: [])
			]
			return contextCells(h, directory, options.id, cells => rows([...hour, ...cells]))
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
