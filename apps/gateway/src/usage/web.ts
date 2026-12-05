import {Array, Boolean, Function, Number, Option, Record, pipe} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import type {Absent, SheetOptions, ToolbarOptions} from '@deslop/components/model'
import {remainderColor, systemColor, systemTextColor} from '@deslop/components/system-colors'
import {Notice} from '@deslop/components/web'
import {BoardCell, BoardCells, BoardNote, BoardPage, BoardPanel} from '@deslop/components/web/board'
import {HardHeader} from '@deslop/components/web/header'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import {BoardState, MirrorChart} from '@deslop/components/web/mirror'
import {LogoTile} from '@deslop/components/web/tile'
import {compactCountOf, countOf} from '@deslop/runtime/shared/format'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {GatewayScreen} from '#app'

import {
	barsOf,
	boardOf,
	budgetAt,
	callsAt,
	callsLabel,
	colorIndexes,
	failing,
	indexOf,
	keyAt,
	momentLabel,
	spendLabel,
	ticksOf,
	tokensLabel,
	totalsAt
} from './screen.ts'

import type {AiProvider} from '#ai-proxy/contract.ts'
import {providerName} from '#ai-proxy/screen.ts'
import {markOf} from '#connections/screen.ts'
import {DirectoryPane} from '#gateway/screen.ts'

const NONE = [
	{label: 'Tokens', value: '—'},
	{label: 'Calls', value: '—'},
	{label: 'Budget', value: '—'},
	{label: 'Failed', value: '—'}
]

// Where the home leads: the header's logo opens every key and server. The list's cells (its sidebar toggle and actions) join it once the list is open, and then the logo returns home.
export function GatewayHeader<M>(
	h: Html.H<M>,
	screen: GatewayScreen,
	mark: string,
	shown: readonly {label: string; value: string}[],
	cells: {readonly toggle?: View.Input<M>; readonly toolbar?: ToolbarOptions | Absent} = {}
) {
	const choose = screen.toolbar(false).choose
	const listed = cells.toolbar !== undefined
	return HardHeader(h, {
		...cells,
		figures: shown,
		leading: choose(
			h.button.attr('type', 'button'),
			'click',
			Function.constant(Boolean.match(listed, {onFalse: Function.constant('all'), onTrue: Function.constant('board')}))
		)
			.attr(
				'aria-label',
				Boolean.match(listed, {onFalse: Function.constant('All keys and servers'), onTrue: Function.constant('Usage')})
			)
			.children(h.img.attrs({alt: '', src: mark}), h.span.children('Gateway')),
		range: {
			choose,
			items: Array.map(TimeFrame.literals, frame => ({
				checked: frame === screen.directory.period,
				id: frame,
				label: frame
			})),
			label: 'Range'
		},
		returnsHome: listed,
		// The range is the header's glyph cells.
		toolbar: Option.getOrUndefined(
			Option.map(Option.fromUndefinedOr(cells.toolbar ?? screen.toolbar(true)), toolbar => ({
				...toolbar,
				actions: Array.filter(toolbar.actions, action => action.symbol !== 'clock')
			}))
		)
	})
}

// The header a problem screen keeps.
export function ProblemHeader<M>(h: Html.H<M>, screen: GatewayScreen, mark: string) {
	return GatewayHeader(h, screen, mark, NONE)
}

// The keys and servers over the range: what the iPhone's home draws, in one page.
export function UsageHome<M>(
	h: Html.H<M>,
	screen: GatewayScreen,
	// The provider marks and Gateway's own, as image sources, and the sheet the header's totals and budgets open.
	marks: {
		readonly logos: Readonly<Record<AiProvider, string>>
		readonly mark: string
		readonly sheet: SheetOptions<View.Input<M>>
	}
) {
	const range = screen.directory.period
	const board = boardOf(range, {
		ai: screen.aiUsage.value,
		keys: screen.keys.value,
		mcp: screen.mcpUsage.value,
		servers: screen.servers.value
	})
	const reads = [screen.keys, screen.servers, screen.aiUsage, screen.mcpUsage]
	// One notice stands for every read that failed: its retry asks for them all again.
	const notices = Option.toArray(
		pipe(
			reads,
			Array.findFirst(read => read.problem !== undefined),
			Option.map(read =>
				Notice(
					h,
					read.problem ?? '',
					Boolean.match(read.retry, {onFalse: Function.constUndefined, onTrue: Function.constant(screen.retry)})
				)
			)
		)
	)
	if (board === undefined) {
		return BoardPage(
			h,
			GatewayHeader(h, screen, marks.mark, NONE),
			Boolean.match(Array.isReadonlyArrayEmpty(notices) && Array.some(reads, read => read.loading), {
				onFalse: Function.constant(notices),
				onTrue: () => BoardNote(h, 'loading', 'Loading…')
			}),
			marks.sheet
		)
	}
	const indexes = colorIndexes(board)
	// The bars are drawn in the system colour of each key and server, the figures and logos in its accessible variant.
	const chart = barsOf(
		board,
		name => `light-dark(${systemColor('light', indexes[name] ?? 0)}, ${systemColor('dark', indexes[name] ?? 0)})`,
		`light-dark(${remainderColor.light}, ${remainderColor.dark})`
	)
	function textOf(name: string) {
		const index = indexes[name] ?? 0
		return `light-dark(${systemTextColor('light', index)}, ${systemTextColor('dark', index)})`
	}
	const ticks = ticksOf(board, range)
	// A half that has not been read is unknown, never zero.
	const aiRead = screen.aiUsage.value !== undefined
	const mcpRead = screen.mcpUsage.value !== undefined
	const empty = aiRead && mcpRead && board.tokens === 0 && board.calls === 0
	const servers = screen.servers.value ?? []
	const named = Record.fromIterableWith(servers, server => [server.id, server])
	return BoardState(h, {
		props: {first: board.first, range},
		view: state => {
			const at = pipe(
				Option.fromUndefinedOr(state.slot),
				Option.flatMap(slot => indexOf(board, slot)),
				Option.getOrElse(() => board.peak)
			)
			const totals = totalsAt(board, at)
			const budget = budgetAt(board, screen.aiUsage.value, at)
			const shown = [
				{
					label: 'Tokens',
					value: Boolean.match(aiRead, {onFalse: Function.constant('—'), onTrue: () => compactCountOf(totals.tokens)})
				},
				{
					label: 'Calls',
					value: Boolean.match(mcpRead, {onFalse: Function.constant('—'), onTrue: () => countOf(totals.calls)})
				},
				{
					label: 'Budget',
					value: Boolean.match(budget === undefined || budget.limit <= 0, {
						onFalse: () => `${Number.round(((budget?.spent ?? 0) / (budget?.limit ?? 1)) * 100, 0)}%`,
						onTrue: Function.constant('—')
					})
				},
				{
					label: 'Failed',
					value: Boolean.match(Array.isReadonlyArrayEmpty(servers), {
						onFalse: () => `${Array.countBy(servers, failing)}/${servers.length}`,
						onTrue: Function.constant('—')
					})
				}
			]
			return BoardPage(
				h,
				GatewayHeader(h, screen, marks.mark, shown),
				[
					...notices,
					BoardPanel(
						h,
						'chart',
						MirrorChart(h, {
							down: chart.down,
							height: 'clamp(200px, 30dvh, 520px)',
							label: `AI tokens and MCP calls, last ${range}`,
							moment: {
								index: at,
								text: `${momentLabel(board, range, at)}: ${pipe(
									shown,
									Array.map(figure => `${figure.label} ${figure.value}`),
									Array.join(', ')
								)}`
							},
							scale: {
								down: {
									name: 'MCP',
									scale: Boolean.match(mcpRead, {
										onFalse: Function.constant('—'),
										onTrue: () => callsLabel(board.calls)
									})
								},
								up: {
									name: 'TOKENS',
									scale: Boolean.match(aiRead, {
										onFalse: Function.constant('—'),
										onTrue: () => compactCountOf(board.tokens)
									})
								}
							},
							slots: board.length,
							ticks,
							up: chart.up,
							watch: state.watch
						})
					),
					empty && BoardNote(h, 'empty', `No usage in the last ${range}`),
					BoardCells(h, [
						...Array.map(board.keys, provider => {
							const use = keyAt(board, at, provider)
							const color = textOf(provider)
							const opened = DirectoryPane.cases.Key.make({provider})
							return BoardCell(h, {
								chart: MirrorChart(h, {
									down: [],
									height: '48px',
									label: `${providerName(provider)} tokens`,
									slots: board.length,
									ticks: [],
									up: chart.keys[provider] ?? [],
									watch: state.watch
								}),
								figures: [
									h.b
										.key('spend')
										.style({'--tint': color})
										.children(Boolean.match(aiRead, {onFalse: Function.constant('—'), onTrue: () => spendLabel(use)})),
									h.span
										.key('tokens')
										.children(Boolean.match(aiRead, {onFalse: Function.constant('—'), onTrue: () => tokensLabel(use)}))
								],
								key: `key:${provider}`,
								name: screen.directory
									.open(RowLink(h, screen.directory.href(opened)), ROW_OPEN, opened)
									.attr('title', providerName(provider))
									.children(providerName(provider)),
								tile: LogoTile(h, {source: marks.logos[provider], tint: color})
							})
						}),
						...Array.map(board.servers, id => {
							const server = Option.fromNullishOr(named[id])
							const name = Option.match(server, {onNone: Function.constant<string>(id), onSome: found => found.name})
							const color = textOf(id)
							const opened = DirectoryPane.cases.Server.make({id})
							return BoardCell(h, {
								chart: MirrorChart(h, {
									down: chart.servers[id] ?? [],
									height: '48px',
									label: `${name} calls`,
									slots: board.length,
									ticks: [],
									up: [],
									watch: state.watch
								}),
								figures: [
									h.b
										.key('calls')
										.style({'--tint': color})
										.children(
											Boolean.match(mcpRead, {
												onFalse: Function.constant('—'),
												onTrue: () => callsLabel(callsAt(board, at, id))
											})
										),
									h.span
										.key('failed')
										.children(
											pipe(
												server,
												Option.exists(failing),
												Boolean.match({onFalse: Function.constant('0 failed'), onTrue: Function.constant('failed')})
											)
										)
								],
								key: `server:${id}`,
								name: screen.directory
									.open(RowLink(h, screen.directory.href(opened)), ROW_OPEN, opened)
									.attr('title', name)
									.children(name),
								tile: LogoTile(h, {...markOf(Option.getOrUndefined(server)), symbol: 'link', tint: color})
							})
						})
					])
				],
				marks.sheet
			)
		}
	})
}
