import {Array, Filter, Function, Option, pipe} from 'effect'

import type {View} from 'effect/ui'

import {momentLabel, ticksOf} from '@deslop/components/board'
import {compactCountFormat, countFormat} from '@deslop/components/format'
import {READY} from '@deslop/components/panes'
import type {PaneRead} from '@deslop/components/panes'
import type {MirrorBar} from '@deslop/components/slots'
import {kpiStrip} from '@deslop/components/web/hero'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {RowLink} from '@deslop/components/web/menu'
import {BoardState} from '@deslop/components/web/mirror'
import type {MirrorOptions} from '@deslop/components/web/mirror'
import type {WebHost} from '@deslop/components/web/page'
import {chartCell, list, row, rowAction, section} from '@deslop/components/web/split'
import type {ColumnOptions, RowMark} from '@deslop/components/web/split'

import type {GatewayScreen} from '#app'

import {barsOf, callsOver, indexOf, keyOver, lookupRead, spanOf, spendLabel, tokensLabel, totalOver} from './screen.ts'
import type {Board} from './screen.ts'

import type {KeyRow} from '#ai-proxy/screen.ts'
import {keyDetail, keyTile} from '#ai-proxy/web.ts'
import type {ServerRow} from '#connections/screen.ts'
import {serverDetail, serverTile} from '#connections/web.ts'
import {DirectoryPane, paneId, shownPane} from '#gateway/screen.ts'

const HUE = 'var(--design-accent-gateway)'
const ERROR = 'var(--design-error)'

// What both columns draw from: the board over the range, and the keys and servers as rows.
export type Directory = {
	readonly board: Option.Option<Board>
	readonly keys: readonly KeyRow[]
	readonly servers: readonly ServerRow[]
}

type Picked = {readonly at: Option.Option<number>; readonly watch: MirrorOptions['watch']}

// The board's slot a tap chose, kept by the chart's state, around a column's content.
function picking(
	h: WebHost,
	key: string,
	screen: GatewayScreen,
	board: Board,
	view: (picked: Picked) => View.Content<never>
) {
	return BoardState(h, {
		key,
		props: {first: board.first, range: screen.directory.usagePeriod},
		view: state =>
			view({at: Option.flatMap(Option.fromUndefinedOr(state.slot), slot => indexOf(board, slot)), watch: state.watch})
	})
}

// Bars over the board's slots under round gridlines, time along the foot; a tap or the arrow keys choose a slot, and a second tap on it the whole range again.
function boardChart(
	board: Board,
	screen: GatewayScreen,
	picked: Picked,
	options: {
		readonly format: (value: number) => string
		readonly height: string
		readonly label: string
		readonly up: readonly MirrorBar[]
	}
) {
	const index = Option.getOrElse(picked.at, () => board.length - 1)
	return {
		down: [],
		grid: options.format,
		height: options.height,
		label: `${options.label}, last ${screen.directory.usagePeriod}`,
		moment: {index, text: momentLabel(board, screen.directory.usagePeriod, index)},
		picked: Option.getOrUndefined(picked.at),
		slots: board.length,
		ticks: ticksOf(board, screen.directory.usagePeriod),
		up: options.up,
		...(picked.watch !== undefined && {watch: picked.watch})
	} satisfies MirrorOptions
}

function keyPane(provider: KeyRow['provider']) {
	return DirectoryPane.cases.Key.make({provider})
}

function serverPane(id: ServerRow['id']) {
	return DirectoryPane.cases.Server.make({id})
}

// Where a key's or server's row leads, and whether it is the one the detail shows.
function opening(screen: GatewayScreen, shown: Option.Option<DirectoryPane>, pane: DirectoryPane) {
	const id = paneId(pane)
	const mark: RowMark = Option.isSome(screen.directory.pane) ? 'chosen' : 'shown'
	return {
		active: Option.exists(shown, found => paneId(found) === id) ? mark : undefined,
		id,
		link: {
			href: screen.directory.href(pane),
			open: (link: ReturnType<typeof RowLink<never>>) => screen.directory.open(link, ROW_OPEN, pane)
		}
	}
}

// The list: what needs him and why, the chart of tokens over the range, then every other key and server with its one number.
export function home(h: WebHost, screen: GatewayScreen, directory: Directory) {
	const shown = shownPane(screen.directory.pane, directory)
	const [calm, needs] = Array.partition(
		directory.servers,
		Filter.fromPredicate(server => Option.isNone(server.problem))
	)
	const [keys, refused] = Array.partition(
		directory.keys,
		Filter.fromPredicate(key => Option.isNone(key.problem))
	)
	const answer = [
		...Array.map(needs, server =>
			row(h, {
				...opening(screen, shown, serverPane(server.id)),
				action: Option.getOrUndefined(
					Option.map(server.action, label =>
						rowAction(h, {disabled: screen.busy, hue: HUE, label}, (el, event) => screen.connect(el, event, server.id))
					)
				),
				mark: serverTile(h, server),
				name: server.name,
				subtitle: Option.getOrUndefined(server.problem),
				wrap: true
			})
		),
		...Array.map(refused, key =>
			row(h, {
				...opening(screen, shown, keyPane(key.provider)),
				color: ERROR,
				mark: keyTile(h, key.provider),
				name: key.name,
				subtitle: Option.getOrUndefined(key.problem)
			})
		)
	]
	function rows(picked: Picked) {
		const span = Option.map(directory.board, board => ({board, slots: spanOf(board, picked.at)}))
		// Each figure is drawn only from its own read: an AI read that failed leaves the keys at —, not at nothing spent.
		const spent = Option.filter(span, () => Option.isSome(screen.aiUsage.value))
		const called = Option.filter(span, () => Option.isSome(screen.mcpUsage.value))
		return [
			Array.isReadonlyArrayNonEmpty(answer) && section(h, 'answer', '', answer),
			...Option.toArray(
				Option.map(spent, found =>
					chartCell(h, {
						chart: boardChart(found.board, screen, picked, {
							format: value => compactCountFormat.format(value),
							height: '140px',
							label: 'AI tokens',
							up: barsOf(found.board, HUE).up
						}),
						total: Option.some({
							unit: Option.match(picked.at, {
								onNone: Function.constant('tokens'),
								onSome: at => `tokens at ${momentLabel(found.board, screen.directory.usagePeriod, at)}`
							}),
							value: tokensLabel(totalOver(found.board, found.slots))
						})
					})
				)
			),
			Array.isReadonlyArrayNonEmpty(keys) &&
				section(
					h,
					'keys',
					'Keys',
					Array.map(keys, key =>
						row(h, {
							...opening(screen, shown, keyPane(key.provider)),
							mark: keyTile(h, key.provider),
							name: key.name,
							value: Option.match(spent, {
								onNone: Function.constant('—'),
								onSome: found => spendLabel(keyOver(found.board, found.slots, key.provider))
							})
						})
					)
				),
			Array.isReadonlyArrayNonEmpty(calm) &&
				section(
					h,
					'servers',
					'Servers',
					Array.map(calm, server =>
						row(h, {
							...opening(screen, shown, serverPane(server.id)),
							mark: serverTile(h, server),
							name: server.name,
							value: Option.match(called, {
								onNone: Function.constant('—'),
								onSome: found => countFormat.format(callsOver(found.board, found.slots, server.id))
							}),
							wrap: true
						})
					)
				)
		]
	}
	return Option.match(directory.board, {
		onNone: () => list(h, {key: 'home', rows: rows({at: Option.none(), watch: undefined})}),
		onSome: board => picking(h, 'home', screen, board, picked => list(h, {key: 'home', rows: rows(picked)}))
	})
}

// A detail with nothing to show: one centred line once the lists it is looked up in answered; until then it waits, and a failed one says so with Retry.
function unavailable(lists: readonly PaneRead[], line: string) {
	return {
		content: Function.constUndefined,
		read: Option.getOrElse(lookupRead(lists), () => ({...READY, problem: Option.some(line)})),
		title: ''
	} satisfies ColumnOptions<never>
}

// The detail beside or over the list: the chosen key or server, else the one saved last; its chart is the list's, cut to it.
export function detail(h: WebHost, screen: GatewayScreen, directory: Directory) {
	return Option.match(shownPane(screen.directory.pane, directory), {
		onNone: () => unavailable([screen.keys, screen.servers], 'No keys or servers'),
		onSome: pane =>
			Option.match(
				DirectoryPane.match(pane, {
					Key: key =>
						pipe(
							directory.keys,
							Array.findFirst(found => found.provider === key.provider),
							Option.map(found => ({names: [], read: screen.aiUsage, subtitle: found.masked, title: found.name}))
						),
					Server: server =>
						pipe(
							directory.servers,
							Array.findFirst(found => found.id === server.id),
							// A server that needs him says why under its name, where a failed connect leaves its page.
							Option.map(found => ({
								names: found.names,
								read: screen.mcpUsage,
								subtitle: Option.getOrElse(found.problem, () => found.host),
								title: found.name
							}))
						)
				}),
				{
					onNone: () =>
						unavailable(
							DirectoryPane.match(pane, {Key: () => [screen.keys], Server: () => [screen.servers]}),
							'Not found'
						),
					onSome: found =>
						({
							content: () =>
								Option.match(directory.board, {
									onNone: Function.constUndefined,
									onSome: board =>
										picking(h, `detail:${paneId(pane)}`, screen, board, picked => {
											const bars = barsOf(board, HUE)
											const slots = spanOf(board, picked.at)
											function chart(up: readonly MirrorBar[], format: (value: number) => string, label: string) {
												return chartCell(h, {
													chart: boardChart(board, screen, picked, {
														format,
														height: 'clamp(160px, 28dvh, 320px)',
														label,
														up
													}),
													total: Option.none()
												})
											}
											return DirectoryPane.match(pane, {
												Key: key => {
													const use = keyOver(board, slots, key.provider)
													return list(h, {
														columns: true,
														key: `key:${key.provider}`,
														rows: [
															kpiStrip(h, 'kpis', [
																{label: 'Spend', value: spendLabel(use)},
																{label: 'Tokens', value: tokensLabel(use)}
															]),
															chart(
																bars.keys[key.provider] ?? [],
																value => compactCountFormat.format(value),
																`${found.title} tokens`
															),
															...keyDetail(h, {provider: key.provider, usage: screen.aiUsage.value})
														]
													})
												},
												Server: server =>
													list(h, {
														columns: true,
														key: `server:${server.id}`,
														rows: [
															kpiStrip(h, 'kpis', [
																{label: 'Calls', value: countFormat.format(callsOver(board, slots, server.id))}
															]),
															chart(
																bars.servers[server.id] ?? [],
																value => countFormat.format(value),
																`${found.title} calls`
															),
															...serverDetail(h, found.names)
														]
													})
											})
										})
								}),
							read: found.read,
							subtitle: found.subtitle,
							title: found.title
						}) satisfies ColumnOptions<never>
				}
			)
	})
}
