import {Array, Function, Option, Predicate} from 'effect'

import {momentLabel} from '@deslop/components/board'
import {noneWithin, percentOf, rangeLabel} from '@deslop/components/format'
import {accountMenu, signOutChoice} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import {Axis, Spark} from '@deslop/components/web/chart'
import {Block, BlockLabel, Readout} from '@deslop/components/web/detail'
import {Notice} from '@deslop/components/web/feedback'
import type {RowLink} from '@deslop/components/web/menu'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import type {PaneOptions} from '@deslop/components/web/shell'
import {Mark} from '@deslop/components/web/status'

import type {DeployScreen} from '#app'
import {HOUR} from '#reads'

import type {Board} from './screen.ts'
import {HISTORY_UNAVAILABLE} from './screen.ts'

import {capacityAxis, capacityBands, hasReadings, peakSlot, peakTone} from '#home/screen.ts'
import type {AppId, ItemId} from '#inventory/contract.ts'
import {itemOwner} from '#inventory/shared.ts'
import {bytesLabel} from '#metrics/screen.ts'

type Machine = Option.Option.Value<DeployScreen['machine']>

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

// The signed-in account's menu: who it is and how to sign out.
export function accountToolbar(screen: DeployScreen) {
	return {
		actions: accountMenu({account: screen.signOutAccount, app: 'Deploy', pending: screen.accountSignOut.pending}),
		choose: signOutChoice(screen.choose, screen.accountSignOut.pressWhen)
	} satisfies ToolbarOptions
}

// The row's address, and whether it is the one the detail shows.
export function opening(screen: DeployScreen, id: ItemId) {
	const href = screen.href(id)
	return {
		active: Option.contains(screen.id, id),
		id,
		link: Predicate.isUndefined(href)
			? undefined
			: {href, open: (link: ReturnType<typeof RowLink<never>>) => screen.selection.select(link, ROW_OPEN, id)}
	} as const
}

// The machine's or one app's last hour: a block per resource, its peak and its spark on the hour's axis.
function resourceBands(h: WebHost, board: Board, machine: Machine, id: Option.Option<AppId>) {
	const bands = capacityBands(board, machine, id)
	if (!hasReadings(bands)) return [Notice(h, {text: noneWithin('readings', rangeLabel('1h'))})]
	const ticks = capacityAxis(board)
	return Array.map(bands, band => {
		const best = peakSlot(band.points, band.capacity)
		const percent = band.metric === 'cpu'
		const quiet = Array.some(band.points, Option.isSome) ? 'idle' : 'not read'
		return Block(h, {key: band.metric, label: `${band.note} · ${rangeLabel('1h')}`}).children(
			BlockLabel(h, {label: `${band.note} · ${rangeLabel('1h')}`}),
			Readout(h, {
				context: Option.match(best, {
					onNone: () => quiet,
					onSome: found => `peak at ${momentLabel(board, HOUR, found.index)}`
				}),
				value: Option.match(best, {
					onNone: Function.constant('—'),
					onSome: found => (percent ? percentOf(found.value) : bytesLabel(found.value))
				})
			}),
			Spark(h, {
				bars: true,
				label: Option.match(best, {
					onNone: () => `${band.note}, ${quiet}`,
					onSome: found =>
						`${band.note}, peak ${percent ? percentOf(found.value) : bytesLabel(found.value)} at ${momentLabel(board, HOUR, found.index)}`
				}),
				max: band.capacity,
				points: band.points,
				tall: true,
				tone: Option.getOrUndefined(Option.flatMap(best, found => Option.fromUndefinedOr(peakTone(found.fraction))))
			}),
			Axis(h, ticks)
		)
	})
}

// Last-hour CPU and RAM on fixed 0–100% of real machine capacity, or why there are none.
export function usageBlocks(
	h: WebHost,
	screen: DeployScreen,
	directory: Directory,
	app: NonNullable<DeployScreen['detail']>
) {
	const board = Option.getOrUndefined(directory.board)
	const machine = Option.getOrUndefined(screen.machine)
	if (!app.charted) return []
	if (Predicate.isUndefined(board) || Predicate.isUndefined(machine)) {
		return [Notice(h, {text: screen.history === 'pending' ? 'Reading history…' : HISTORY_UNAVAILABLE}).key('usage')]
	}
	return resourceBands(h, board, machine, Option.some(itemOwner(app.item)))
}

// The machine's page: last-hour CPU, RAM and Disk histories on fixed 0–100% of real capacity.
export function machinePage(h: WebHost, screen: DeployScreen, directory: Directory) {
	return Option.match(screen.machine, {
		onNone: () => ({content: Function.constUndefined, controls: undefined, read: screen.inventoryRead, title: ''}),
		onSome: machine =>
			({
				content: () =>
					Option.match(directory.board, {
						onNone: Function.constUndefined,
						onSome: board => resourceBands(h, board, machine, Option.none())
					}),
				lead: Mark(h, {symbol: 'server.rack'}),
				read: screen.historyRead,
				title: machine.name
			}) satisfies PaneOptions<never>
	})
}
