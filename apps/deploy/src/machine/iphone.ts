import {Array, Function, Match, Option, pipe} from 'effect'

import {SLOTS, momentLabel, ticksOf} from '@deslop/components/board'
import {swipeRow} from '@deslop/components/native/commands'
import type {FigureOptions} from '@deslop/components/native/figures'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState} from '@deslop/components/native/mirror'
import type {MirrorOptions} from '@deslop/components/native/mirror'
import {Modifier} from '@deslop/components/native/modifiers'
import {chartCell, list, row, rowAction, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {LogoTile} from '@deslop/components/native/tile'
import {READY, shownItem} from '@deslop/components/panes'
import type {MirrorBar} from '@deslop/components/slots'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {DeployScreen} from '#app'

import {MACHINE, boardOfHistory, cpuBarsOf, cpuLabel, indexOf, memoryAt, memoryBarsOf, usedLabel} from './screen.ts'
import type {Board, HistoryNotice} from './screen.ts'

import type {AppId} from '#inventory/contract.ts'
import {cover} from '#inventory/iphone.ts'
import {SECTIONS, shown} from '#inventory/screen.ts'
import {itemOwner} from '#inventory/shared.ts'
import {bytesLabel} from '#metrics/screen.ts'

// The chart's height on the home, and under a detail's title.
const CHART = {detail: {height: 110, inlineNotice: true}, home: {height: 150, inlineNotice: false}} as const

// What both columns draw from: the history as a board over the range, the app's hue, and the scheme.
export type Directory = {
	readonly board: Option.Option<Board>
	readonly hue: string
	readonly range: DeployScreen['historyRange']
	readonly scheme: Scheme
}

export function directoryOf(screen: DeployScreen, scheme: Scheme) {
	return {
		board: pipe(
			screen.machine,
			Option.flatMap(machine => machine.history),
			Option.map(history => boardOfHistory(history, screen.historyRange))
		),
		hue: palettes[scheme].accent.deploy,
		range: screen.historyRange,
		scheme
	} satisfies Directory
}

// A history problem: red with Retry when asking again can help, else amber.
function noticeRow(screen: DeployScreen, directory: Directory, id: string, notice: HistoryNotice) {
	const palette = palettes[directory.scheme]
	return row<never>(system, {
		action: notice.retry
			? rowAction<never>(system, {disabled: false, hue: directory.hue, label: 'Retry'}, el =>
					screen.retry(el, 'buttonPress')
				)
			: undefined,
		color: notice.retry ? palette.error : palette.warning,
		id,
		name: notice.line
	})
}

// Why a section's history may be missing, with Retry, in the section it belongs to.
export function problemRow(screen: DeployScreen, directory: Directory, id: string, problem: Option.Option<string>) {
	return Option.getOrUndefined(Option.map(problem, line => noticeRow(screen, directory, id, {line, retry: true})))
}

// A refresh failure must not push the service under the finger away. Keep Retry in the list’s status bar.
export function historyStatus(screen: DeployScreen, directory: Directory) {
	if (Option.isNone(directory.board)) return undefined
	return Option.getOrUndefined(
		Option.map(screen.historyNotice, notice =>
			notice.retry
				? screen.retry(system.Button<never>().key('retry-history').prop('label', 'Retry history'), 'buttonPress')
				: system.Text<never>().key('history-status').prop('text', notice.line)
		)
	)
}

// Only the plot waits for history. A detail carries its own notice when the list is out of sight.
function historyCells(
	screen: DeployScreen,
	directory: Directory,
	place: {readonly height: number; readonly inlineNotice: boolean},
	chart: (board: Board) => ReturnType<typeof chartCell<never>>
) {
	const board = Option.getOrUndefined(directory.board)
	if (board !== undefined) {
		return [
			chart(board),
			place.inlineNotice &&
				Option.getOrUndefined(
					Option.map(screen.historyNotice, found =>
						section<never>(system, 'history', '', noticeRow(screen, directory, 'history', found))
					)
				)
		]
	}
	if (screen.historyFailed) {
		return [
			section<never>(
				system,
				'history',
				'',
				noticeRow(screen, directory, 'history', {line: 'Couldn’t load history', retry: true})
			)
		]
	}
	// A figure and the bars' place, drawn as the system's placeholder at the size the chart takes, so nothing under it moves when the bars land.
	return [
		section<never>(
			system,
			'chart',
			'',
			system
				.Column<never>()
				.key('chart')
				.prop('alignment', 'leading')
				.prop('spacing', 12)
				.prop('modifiers', [
					Modifier.cases.redacted.make({reasons: ['placeholder']}),
					Modifier.cases.accessibilityLabel.make({label: 'Loading history'})
				])
				.children(
					system
						.Text<never>()
						.prop('text', '00.0 GB Memory')
						.prop('modifiers', [
							Modifier.cases.font.make({textStyle: Option.some('title2'), weight: Option.some('bold')})
						]),
					system
						.Column<never>()
						.prop('modifiers', [
							Modifier.cases.frame.make({height: Option.some(place.height), maxWidth: Option.some(Infinity)})
						])
				)
		)
	]
}

// What the moment under a finger read, else the latest: every number follows it.
function momentAt(board: Board, slot: Option.Option<number>) {
	return pipe(
		Option.flatMap(slot, found => indexOf(board, found)),
		Option.getOrElse(() =>
			pipe(board.moments, Array.findLastIndex(Option.isSome), Option.getOrElse(Function.constant(SLOTS - 1)))
		),
		index => Option.flatten(Option.fromUndefinedOr(board.moments[index]))
	)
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
export function home(h: PhoneHost, screen: DeployScreen, directory: Directory, layout: {readonly beside: boolean}) {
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
			const moment = Option.flatMap(directory.board, board => momentAt(board, Option.fromUndefinedOr(state.slot)))
			function appRow(app: DeployScreen['list'][number], options: {readonly valued: boolean}) {
				// A job reads when it runs next, any other service what it held in the moment.
				const reading = app.job ? app.next : shown(memoryAt(moment, Option.some(itemOwner(app.item))), bytesLabel)
				// Logs and Expose sit under a swipe on the row, so neither needs the detail first.
				return swipeRow<never>(system, {
					actions: app.swipe,
					choose: screen.choose,
					content: row<never>(system, {
						color: pipe(
							Match.value(app.item.health),
							Match.when('error', Function.constant(palettes[scheme].error)),
							Match.when('warning', Function.constant(palettes[scheme].warning)),
							Match.orElse(Function.constant(undefined))
						),
						id: app.id,
						mark: cover(scheme, app.item),
						name: app.title,
						// Why it needs a look, and since when, without opening it.
						subtitle: app.reason,
						value: options.valued ? reading : undefined
					}),
					id: app.id,
					tint: palettes[scheme].accent.deploy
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
					...historyCells(screen, directory, CHART.home, board =>
						chartCell<never>(system, {
							chart: boardChart(board, directory.range, cpuBarsOf(board, directory.hue)),
							pick: state.pick,
							range: {choose: screen.choose, ranges: TimeFrame.literals, selected: screen.range},
							total: Option.some({
								unit: 'CPU',
								value: shown(
									Option.flatMap(moment, found => found.cpu),
									cpuLabel
								)
							})
						})
					),
					...Option.toArray(
						Option.map(screen.machine, machine =>
							section<never>(
								system,
								'machine',
								'',
								row<never>(system, {
									id: MACHINE,
									mark: LogoTile<never>(system, {scheme, symbol: 'desktopcomputer', tint: palettes[scheme].secondary}),
									name: machine.name,
									value: shown(memoryAt(moment, Option.none()), used => usedLabel(used, machine.memoryTotal))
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
				// Beside the open detail, the service it shows is selected before any tap.
				selection: {
					id: shownItem<string>({beside: layout.beside, chosen: screen.selection.id, opensOn: screen.id}),
					select: screen.chosen
				}
			})
		}
	})
}

// A detail's list under its memory chart, the machine's or one service's, where a finger across the bars names each moment. The list is there from the first frame: only the chart waits for the history, in a place kept for it.
export function withChart(
	h: PhoneHost,
	screen: DeployScreen,
	directory: Directory,
	options: {
		// The numbers beside memory in the chart's header, such as the service's CPU now.
		readonly figures: readonly FigureOptions[]
		readonly id: Option.Option<AppId>
		readonly key: string
	},
	rows: (chart: ReturnType<typeof historyCells>) => ReturnType<typeof list<never>>
) {
	return BoardState(h, {
		key: options.key,
		props: {
			first: Option.match(directory.board, {onNone: Function.constant(0), onSome: found => found.first}),
			span: Option.some(directory.range)
		},
		view: state =>
			rows(
				historyCells(screen, directory, CHART.detail, board =>
					chartCell<never>(system, {
						chart: boardChart(board, directory.range, memoryBarsOf(board, directory.hue, options.id)),
						figures: options.figures,
						height: CHART.detail.height,
						pick: state.pick,
						total: Option.some({
							unit: 'Memory',
							value: shown(memoryAt(momentAt(board, Option.fromUndefinedOr(state.slot)), options.id), bytesLabel)
						})
					})
				)
			)
	})
}

// The machine's page: its memory over the range, its disk and its load beside it.
export function machinePage(h: PhoneHost, screen: DeployScreen, directory: Directory) {
	return Option.match(screen.machine, {
		onNone: () => ({content: Function.constUndefined, read: screen.inventoryRead, title: ''}),
		onSome: machine =>
			({
				content: () =>
					withChart(
						h,
						screen,
						directory,
						{
							figures: [
								{label: 'Disk', value: machine.disk},
								...Option.toArray(Option.map(screen.load, value => ({label: 'Load', value})))
							],
							id: Option.none(),
							key: `detail:${MACHINE}`
						},
						chart => list<never>(system, {key: MACHINE, rows: chart})
					),
				read: READY,
				title: machine.name
			}) satisfies ColumnOptions<never>
	})
}
