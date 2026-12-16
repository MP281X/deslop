import {Function, Option, Predicate, Struct, pipe} from 'effect'

import {text, type PhoneHost} from '@deslop/components/native/grouped'
import {list, row, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {NO_SEPARATOR, system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {iphonePalettes} from '@deslop/components/tokens'

import type {DeployScreen} from '#app'

import {MACHINE, boardOfHistory, type Board} from './screen.ts'

import {LIVE, type ProcessPick} from '#app-detail/screen.ts'
import {resourceBands} from '#home/iphone.ts'
import type {AppId} from '#inventory/contract.ts'

// What both columns draw from: the hour's history as a board, and the theme.
export type Directory = {readonly board: Option.Option<Board>; readonly theme: Theme}

export function directoryOf(screen: DeployScreen, theme: Theme) {
	return {
		board: pipe(
			screen.machine,
			Option.flatMap(Struct.get('history')),
			Option.map(history => boardOfHistory(history, 'hour'))
		),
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

export type Cells = readonly ReturnType<typeof section<never>>[]

export function withChart(
	_h: PhoneHost,
	screen: DeployScreen,
	directory: Directory,
	options: {readonly id: Option.Option<AppId>; readonly key: string},
	rows: (chart: Cells, pick: ProcessPick) => ReturnType<typeof list<never>>
) {
	const status = screen.history === 'pending' ? 'Reading history…' : 'History unavailable'
	const board = Option.getOrUndefined(directory.board)
	const machine = Option.getOrUndefined(screen.machine)
	if (Predicate.isUndefined(machine)) return rows([], LIVE)
	const content = Predicate.isUndefined(board)
		? text(status, [NO_SEPARATOR])
		: resourceBands(directory.theme, machine, board, options.id).prop('modifiers', [NO_SEPARATOR])
	return rows([section<never>(system, options.key, '', [content])], LIVE)
}

// The machine's page: CPU, RAM and Disk over the last hour on fixed 0–100% of real capacity.
export function machinePage(h: PhoneHost, screen: DeployScreen, directory: Directory) {
	return Option.match(screen.machine, {
		onNone: () => ({content: Function.constUndefined, read: screen.inventoryRead, title: ''}),
		onSome: machine =>
			({
				content: () =>
					withChart(h, screen, directory, {id: Option.none(), key: `detail:${MACHINE}`}, chart =>
						list<never>(system, {key: MACHINE, rows: [...chart]})
					),
				read: screen.historyRead,
				title: machine.name
			}) satisfies ColumnOptions<never>
	})
}
