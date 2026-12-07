import {Array, DateTime, Filter, Function, Option, pipe} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {momentLabel, ticksOf} from '@deslop/components/board'
import type {MirrorBar} from '@deslop/components/slots'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {RowLink} from '@deslop/components/web/menu'
import {BoardState} from '@deslop/components/web/mirror'
import type {MirrorOptions} from '@deslop/components/web/mirror'
import {chartCell, list, row, rowAction, section} from '@deslop/components/web/split'
import type {ColumnOptions, RowMark} from '@deslop/components/web/split'
import {compactCountFormat, countFormat} from '@deslop/runtime/shared/format'

import type {GatewayScreen} from '#app'

import {barsOf, callsOver, indexOf, keyOver, spanOf, spendLabel, totalsOver} from './screen.ts'
import type {Board} from './screen.ts'

import {PROVIDERS} from '#ai-proxy/screen.ts'
import type {KeyRow} from '#ai-proxy/screen.ts'
import {keyDetail, keyTile} from '#ai-proxy/web.ts'
import type {ServerRow} from '#connections/screen.ts'
import {serverDetail, serverTile} from '#connections/web.ts'
import {DirectoryPane, paneId} from '#gateway/screen.ts'

const HUE = 'var(--design-accent-gateway)'
const ERROR = 'var(--design-error)'

// What both columns draw from: the board over the range, and the keys and servers as rows.
export type Directory = {
	readonly board: Option.Option<Board>
	readonly keys: readonly KeyRow[]
	readonly servers: readonly ServerRow[]
}

type Picked = {readonly at: Option.Option<number>; readonly watch: MirrorOptions['watch']}

// The key or server the detail shows: the one chosen, else the one saved last.
function shownPane(screen: GatewayScreen, directory: Directory) {
	return Option.orElse(screen.directory.pane, () =>
		pipe(
			[
				...Array.map(directory.keys, key => ({
					addedAt: key.addedAt,
					pane: DirectoryPane.cases.Key.make({provider: key.provider})
				})),
				...Array.map(directory.servers, server => ({
					addedAt: server.addedAt,
					pane: DirectoryPane.cases.Server.make({id: server.id})
				}))
			],
			Array.reduce(Option.none<{readonly addedAt: DateTime.Utc; readonly pane: DirectoryPane}>(), (best, next) =>
				Option.match(best, {
					onNone: () => Option.some(next),
					onSome: found => (DateTime.isLessThan(next.addedAt, found.addedAt) ? best : Option.some(next))
				})
			),
			Option.map(found => found.pane)
		)
	)
}

// The board's slot a tap chose, kept by the chart's state, around a column's content.
function picking(
	h: Html.H<never>,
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

// The list: what needs him, the chart of tokens over the range, then every other key and server with its one number.
export function home(h: Html.H<never>, screen: GatewayScreen, directory: Directory) {
	const shown = shownPane(screen, directory)
	const [calm, needs] = Array.partition(
		directory.servers,
		Filter.fromPredicate(server => Option.isNone(server.item.problem))
	)
	const [refused, keys] = Array.partition(
		directory.keys,
		Filter.fromPredicate(key => key.refused)
	)
	const answer = [
		...Array.map(needs, server =>
			row(h, {
				...opening(screen, shown, serverPane(server.id)),
				action: rowAction(
					h,
					{
						disabled: screen.busy,
						hue: HUE,
						label: Option.contains(server.action, 'Reconnect') ? 'Reconnect' : 'Sign In'
					},
					(el, event) => screen.connect(el, event, server.id)
				),
				mark: serverTile(h, server),
				name: server.item.title
			})
		),
		...Array.map(refused, key =>
			row(h, {
				...opening(screen, shown, keyPane(key.provider)),
				color: ERROR,
				mark: keyTile(h, key.provider),
				name: key.item.title
			})
		)
	]
	function rows(picked: Picked) {
		const span = Option.map(directory.board, board => ({board, slots: spanOf(board, picked.at)}))
		return [
			Array.isReadonlyArrayNonEmpty(answer) && section(h, 'answer', '', answer),
			...Option.toArray(
				Option.map(span, found =>
					chartCell(h, {
						chart: boardChart(found.board, screen, picked, {
							format: value => compactCountFormat.format(value),
							height: '140px',
							label: 'AI tokens',
							up: barsOf(found.board, Function.constant(HUE), HUE).up
						}),
						total: Option.some({
							unit: Option.match(picked.at, {
								onNone: Function.constant('tokens'),
								onSome: at => `tokens at ${momentLabel(found.board, screen.directory.usagePeriod, at)}`
							}),
							value: compactCountFormat.format(totalsOver(found.board, found.slots).tokens)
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
							name: key.item.title,
							value: Option.match(span, {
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
							name: server.item.title,
							value: Option.match(span, {
								onNone: Function.constant('—'),
								onSome: found => countFormat.format(callsOver(found.board, found.slots, server.id))
							})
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

// A detail with nothing to show: one centred line, said only once both lists are read; until then it waits, and a failed list says so once, in the list.
function unavailable(screen: GatewayScreen, line: string) {
	const read = Option.isSome(screen.keys.value) && Option.isSome(screen.servers.value)
	return {
		content: Function.constUndefined,
		read: {
			loading: !read && Option.isNone(screen.keys.problem) && Option.isNone(screen.servers.problem),
			problem: Option.liftPredicate(line, () => read),
			retry: false
		},
		title: ''
	} satisfies ColumnOptions<never>
}

// The detail beside or over the list: the chosen key or server, else the one saved last; its chart is the list's, cut to it.
export function detail(h: Html.H<never>, screen: GatewayScreen, directory: Directory) {
	return Option.match(shownPane(screen, directory), {
		onNone: () => unavailable(screen, 'No keys or servers'),
		onSome: pane =>
			Option.match(
				DirectoryPane.match(pane, {
					Key: key =>
						pipe(
							directory.keys,
							Array.findFirst(found => found.provider === key.provider),
							Option.map(found => ({read: screen.aiUsage, subtitle: found.masked, title: PROVIDERS[key.provider].name}))
						),
					Server: server =>
						pipe(
							directory.servers,
							Array.findFirst(found => found.id === server.id),
							Option.map(found => ({read: screen.mcpUsage, subtitle: found.detail, title: found.item.title}))
						)
				}),
				{
					onNone: () => unavailable(screen, 'Not found'),
					onSome: found =>
						({
							content: () =>
								Option.match(directory.board, {
									onNone: Function.constUndefined,
									onSome: board =>
										picking(h, `detail:${paneId(pane)}`, screen, board, picked => {
											const bars = barsOf(board, Function.constant(HUE), HUE)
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
												Key: key =>
													list(h, {
														columns: true,
														key: `key:${key.provider}`,
														rows: [
															chart(
																bars.keys[key.provider] ?? [],
																value => compactCountFormat.format(value),
																`${found.title} tokens`
															),
															...keyDetail(h, {provider: key.provider, usage: screen.aiUsage.value})
														]
													}),
												Server: server =>
													list(h, {
														columns: true,
														key: `server:${server.id}`,
														rows: [
															chart(
																bars.servers[server.id] ?? [],
																value => countFormat.format(value),
																`${found.title} calls`
															),
															...serverDetail(
																h,
																pipe(
																	screen.servers.value,
																	Option.flatMap(Array.findFirst(item => item.id === server.id)),
																	Option.match({onNone: Function.constant(0), onSome: item => item.tools})
																)
															)
														]
													})
											})
										})
								}),
							// Until the board is drawn the detail waits as the read does.
							read: {
								loading: Option.isNone(directory.board) && Option.isNone(found.read.problem),
								problem: found.read.problem,
								retry: found.read.retry
							},
							subtitle: found.subtitle,
							title: found.title
						}) satisfies ColumnOptions<never>
				}
			)
	})
}
