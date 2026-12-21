import type {DateTime} from 'effect'
import {Array, Function, Option, Predicate} from 'effect'

import {SLOTS} from '@deslop/components/board'
import {couldNotLoad, listTitle, rangeLabel, READING} from '@deslop/components/format'
import {PaneRead, READY} from '@deslop/components/panes'
import {Range} from '@deslop/components/range'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {Moments, Tracks} from '@deslop/components/web/chart'
import {Button, Segmented, SegmentButton} from '@deslop/components/web/controls'
import {Block, Facts} from '@deslop/components/web/detail'
import {Empty, Notice} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {bones} from '@deslop/components/web/place'
import type {PaneOptions} from '@deslop/components/web/shell'
import {Mark} from '@deslop/components/web/status'
import {Cell, Ends, Meta, RowTarget, Table, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'

import type {DeployScreen} from '#app'

import type {Board} from './screen.ts'
import {HISTORY_UNAVAILABLE, noReadings} from './screen.ts'

import {capacityAxis, capacityBands, hasReadings, restartTrack, stateLine, trackOf} from '#home/screen.ts'
import {heatTable, hostStrip, opening, trackSpark} from '#home/view.ts'
import type {OpeningOptions} from '#home/view.ts'
import type {AppId} from '#inventory/contract.ts'
import {rowLabel} from '#inventory/screen.ts'
import {itemOwner} from '#inventory/shared.ts'
import {cover} from '#inventory/web.ts'

// What a search on the home finds: a name with its state word leading its line.
const FOUND_COLUMNS = {
	figure: {end: true, label: 'Usage', width: 'minmax(104px, 168px)'},
	name: {label: 'Name', width: 'minmax(0, 1fr)'}
} satisfies Record<string, ColumnOptions>

export type Machine = Option.Option.Value<DeployScreen['machine']>

// Colour is for state only: a quiet row has none.
export function toneOf(health: string) {
	if (health === 'error') return 'error' as const
	if (health === 'warning') return 'warning' as const
	return undefined
}

export function problemRow(h: WebHost, id: string, problem: Option.Option<string>) {
	return Option.getOrUndefined(Option.map(problem, text => Notice(h, {text, tone: 'warning'}).key(id)))
}

// The hour's history as a board, which both columns draw from.
export type Directory = {readonly board: Option.Option<Board>}
export function directoryOf(screen: DeployScreen) {
	return {board: screen.board} satisfies Directory
}

// The machine's or one service's span in one block: CPU and RAM, Disk for the machine and a service's restarts, stacked on one time axis, so a spike reads straight down to the restart under it.
export function resourceBands(
	h: WebHost,
	board: Board,
	machine: Machine,
	id: Option.Option<AppId>,
	restarts: Option.Option<{readonly at: readonly DateTime.Utc[]; readonly pending: boolean}> = Option.none()
) {
	const bands = capacityBands(board, machine, id)
	// While the range is on its way the tracks stand in their place, so the readings land without moving what is under them.
	if (
		!hasReadings(bands) &&
		!board.pending &&
		!Option.exists(restarts, found => found.pending || Array.isReadonlyArrayNonEmpty(found.at))
	) {
		return [Notice(h, {text: noReadings(board.range)}).key('usage')]
	}
	const label = `${Option.isSome(id) ? 'Usage' : 'Machine'} · ${rangeLabel(board.range)}`
	return [
		Block(h, {key: 'usage', label}).children(
			Tracks(h, {
				axis: capacityAxis(board),
				key: 'tracks',
				label,
				tracks: [
					...Array.map(bands, band => {
						const track = trackOf(band, {note: 'reading', service: Option.isSome(id)})
						return {
							chart: trackSpark(h, track, {pending: board.pending}),
							key: band.metric,
							label: track.label,
							note: board.pending ? READING : track.note,
							tone: track.tone
						}
					}),
					...Option.toArray(
						Option.map(restarts, found => {
							const track = restartTrack(board, found)
							return {
								chart: Moments(h, {
									at: track.at,
									from: track.from,
									label: track.summary,
									slots: SLOTS,
									to: track.to,
									tone: track.tone
								}),
								key: 'restarts',
								label: track.label,
								note: track.note,
								tone: track.tone
							}
						})
					)
				]
			})
		)
	]
}

// The span's CPU, RAM and restarts on fixed 0–100% of real machine capacity, or why there are none.
export function usageBlocks(
	h: WebHost,
	screen: DeployScreen,
	directory: Directory,
	app: NonNullable<DeployScreen['detail']>
) {
	const board = Option.getOrUndefined(directory.board)
	const machine = Option.getOrUndefined(screen.machine)
	if (!app.charted) return []
	if (Predicate.isNotUndefined(machine) && (Predicate.isNotUndefined(board) || screen.history === 'pending')) {
		return resourceBands(h, board ?? screen.processBoard, machine, Option.some(itemOwner(app.item)), app.restarts)
	}
	// Restarts are read apart from the history, so a history that failed still says how often the service restarted.
	return [
		Notice(h, {text: screen.history === 'pending' ? READING : HISTORY_UNAVAILABLE}).key('usage'),
		...Option.toArray(
			Option.map(app.restarts, found => {
				const track = restartTrack(screen.processBoard, found)
				return Facts(h, 'restarts', [{key: 'restarts', label: track.label, value: track.note}])
			})
		)
	]
}

// A row a search found: its mark, its name opening its detail, and its line, the state word first when it needs a look.
function nameCell(h: WebHost, screen: OpeningOptions, app: DeployScreen['homeRows'][number]) {
	const open = opening(screen, app.id)
	return Cell(h, FOUND_COLUMNS.name, {name: true}).children(
		cover(h, app.item),
		Predicate.isUndefined(open.link)
			? Text(h, {ends: true, text: app.title})
			: RowTarget(h, open.link, {current: open.active, label: rowLabel(app)}).children(Ends(h, app.title)),
		...Option.toArray(Option.map(stateLine(app), line => Meta(h, line)))
	)
}

// The span every figure reads, inline: 10 m · 1 h · 24 h · 7 d, and 30 d where the pane is wide.
export function rangeSwitch(h: WebHost, screen: DeployScreen) {
	return Segmented(h, 'Range').children(
		Array.map(Range.literals, range =>
			screen.pickSpan(
				SegmentButton(h, {current: screen.range === range, label: rangeLabel(range), wide: range === '30d'}),
				'click',
				range
			)
		)
	)
}

// The machine beside the list where no service is chosen: its CPU, RAM and disk over the span, each on fixed 0–100 % of real capacity with its peak.
export function hostPane(h: WebHost, screen: DeployScreen, directory: Directory) {
	return Option.match(screen.machine, {
		onNone: () => ({content: Function.constUndefined, read: screen.inventoryRead, title: ''}),
		onSome: machine =>
			({
				content: () =>
					Option.match(directory.board, {
						onNone: () =>
							screen.history === 'failed'
								? [Notice(h, {text: HISTORY_UNAVAILABLE}).key('history')]
								: resourceBands(h, screen.processBoard, machine, Option.none()),
						onSome: board => resourceBands(h, board, machine, Option.none())
					}),
				lead: Mark(h, {symbol: 'server.rack'}),
				read: screen.inventoryRead,
				title: machine.name
			}) satisfies PaneOptions<never>
	})
}

// The machine's page, the app's home: the live CPU · RAM · Disk strip, then every service ranked by heat, trouble first. A search shows only what it finds.
export function machinePage(h: WebHost, screen: DeployScreen) {
	const failed = PaneRead.is('Failed')(screen.inventoryRead) ? screen.inventoryRead : undefined
	return {
		content: () => {
			if (screen.searching && PaneRead.is('Ready')(screen.inventoryRead)) {
				return [
					Array.isReadonlyArrayEmpty(screen.homeRows)
						? Empty(h, {symbol: STATE_SYMBOLS.search, title: screen.emptyLabel})
						: Table(h, {
								columns: [FOUND_COLUMNS.name, FOUND_COLUMNS.figure],
								headless: true,
								key: 'found',
								label: screen.searchPrompt,
								// Why it needs a look is the answer here, so its line takes the lines it needs rather than end in an ellipsis.
								rows: Array.map(screen.homeRows, app =>
									TableRow(h, {key: app.id, wrap: true}).children(
										nameCell(h, screen, app),
										Cell(h, FOUND_COLUMNS.figure)
									)
								)
							})
				]
			}
			return [
				hostStrip(h, screen),
				Predicate.isNotUndefined(failed)
					? Empty(h, {
							actions: [screen.retry(Button(h), 'click').children('Retry')],
							cause: failed.cause,
							symbol: STATE_SYMBOLS.failed,
							title: couldNotLoad(failed.noun),
							tone: 'error'
						})
					: heatTable(h, screen)
			]
		},
		controls: rangeSwitch(h, screen),
		lead: Mark(h, {symbol: 'server.rack'}),
		read: Predicate.isNotUndefined(failed) ? READY : screen.inventoryRead,
		title: listTitle(screen.machineTitle, screen.query),
		waiting: () => [hostStrip(h, screen), bones(h, 'services', 12, {head: true, mark: true, twoLine: true})]
	} satisfies PaneOptions<never>
}
