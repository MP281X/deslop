import {Array, Boolean, Function, Number, Option, Predicate, pipe} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {momentLabel, ticksOf} from '@deslop/components/board'
import type {Absent, ToolbarOptions} from '@deslop/components/model'
import {remainderColor, systemColor, systemTextColor} from '@deslop/components/system-colors'
import {Notice} from '@deslop/components/web'
import {BoardCell, BoardCells, BoardNote, BoardPage, BoardPanel} from '@deslop/components/web/board'
import {HardHeader} from '@deslop/components/web/header'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import {BoardState, MirrorChart} from '@deslop/components/web/mirror'
import {LogoTile} from '@deslop/components/web/tile'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {DeployScreen} from '#app'

import {
	barsOf,
	boardOf,
	colorOrder,
	cpuLabel,
	indexOf,
	load,
	memoryLabel,
	serviceOf,
	servicesAt,
	storageLabel
} from './screen.ts'
import type {Board} from './screen.ts'

import {artwork} from '#inventory/artwork.gen.ts'
import type {AppId} from '#inventory/contract.ts'
import {markOf, symbolOf} from '#inventory/screen.ts'
import {webSection} from '#inventory/web.ts'
import type {WebHost, WebUi} from '#inventory/web.ts'
import type {MachineHistory} from '#metrics/contract.ts'
import {cpuPercentOf} from '#metrics/screen.ts'

const NONE = [
	{label: 'CPU', value: '—'},
	{label: 'RAM', value: '—'},
	{label: 'Disk', value: '—'}
]

const GIB = 1024 ** 3

const boards = new WeakMap<MachineHistory, {board: Board; range: TimeFrame}>()

// The signed-in account's menu: who it is and how to sign out, the avatar's items in the hard bar.
export function accountToolbar(screen: DeployScreen) {
	return Option.match(Option.fromUndefinedOr(screen.signOutAccount), {
		onNone: () => ({actions: [], choose: screen.choose}),
		onSome: account => {
			const signOut = screen.accountSignOut
			return {
				actions: [
					{
						id: 'options',
						label: 'Deploy controls',
						menu: [
							...Boolean.match(Predicate.isString(account), {
								onFalse: () => [],
								onTrue: () => [{disabled: true, id: 'account', label: `@${account}`}]
							}),
							{
								disabled: signOut.pending,
								id: 'sign-out',
								label: 'Sign out',
								symbol: 'rectangle.portrait.and.arrow.right'
							}
						],
						symbol: 'ellipsis'
					}
				],
				choose: (el, event, idOf) =>
					signOut.press(screen.choose(el, event, idOf), event, payload => idOf(payload) === 'sign-out')
			} satisfies ToolbarOptions
		}
	})
}

// The one hard bar every screen carries: the logo on the home and on a service opens every service, the list's goes back to the home.
export function DeployHeader<M>(
	h: Html.H<M>,
	screen: DeployScreen,
	shown: readonly {label: string; value: string}[],
	home: boolean,
	cells: {
		readonly search?: View.Input<M>
		readonly toggle?: View.Input<M>
		readonly toolbar?: ToolbarOptions | Absent
	} = {}
) {
	const logo = h.button.attr('type', 'button')
	const toList = home || screen.selection.id !== undefined
	return HardHeader(h, {
		figures: shown,
		...cells,
		leading: Boolean.match(toList, {
			onFalse: () => screen.selection.back(logo, 'click'),
			onTrue: () => screen.choose(logo, 'click', Function.constant('services'))
		})
			.attr(
				'aria-label',
				Boolean.match(toList, {onFalse: Function.constant('Overview'), onTrue: Function.constant('All services')})
			)
			.children(h.img.attrs({alt: '', src: artwork.deploy}), h.span.children('Deploy')),
		range: {
			choose: screen.choose,
			items: Array.map(TimeFrame.literals, frame => ({checked: frame === screen.range, id: frame, label: frame})),
			label: 'Range'
		},
		returnsHome: !toList
	})
}

// What the history says about itself, as the app said it before: a read to retry, or a source's problem.
function Status<M>(h: Html.H<M>, screen: DeployScreen) {
	return [
		screen.listStatus !== undefined &&
			Notice(
				h,
				screen.listStatus,
				Boolean.match(screen.inventoryFailed, {
					onFalse: Function.constUndefined,
					onTrue: Function.constant(screen.retry)
				})
			),
		screen.historyStatus !== undefined &&
			Notice(
				h,
				screen.historyStatus.text,
				Boolean.match(screen.historyStatus.retry, {
					onFalse: Function.constUndefined,
					onTrue: Function.constant(screen.retry)
				})
			)
	]
}

// The machine and the services busy in the range: what the iPhone's home draws, in one page.
export function DeployHome<M>(h: Html.H<M>, screen: DeployScreen) {
	// A board's bars depend only on its readings and colours, so a tap redraws the figures and leaves the charts as they were.
	const drawing = Option.map(Option.fromUndefinedOr(screen.machine?.history), history => {
		const saved = boards.get(history)
		const board = Boolean.match(saved?.range === screen.range, {
			onFalse: () => boardOf(history, screen.range),
			onTrue: () => saved?.board ?? boardOf(history, screen.range)
		})
		boards.set(history, {board, range: screen.range})
		const labels = screen.machine?.workloadNames ?? {}
		const known = colorOrder(labels, board)
		function indexOfService(id: AppId) {
			return pipe(
				known,
				Array.findFirstIndex(name => name === id),
				Option.getOrElse(Function.constant(0))
			)
		}
		return {
			board,
			chart: barsOf(
				board,
				id => `light-dark(${systemColor('light', indexOfService(id))}, ${systemColor('dark', indexOfService(id))})`,
				`light-dark(${remainderColor.light}, ${remainderColor.dark})`
			),
			history,
			labels,
			textOf: (id: AppId) =>
				`light-dark(${systemTextColor('light', indexOfService(id))}, ${systemTextColor('dark', indexOfService(id))})`,
			ticks: ticksOf(board, screen.range)
		}
	})
	return BoardState(h, {
		props: {
			first: Option.match(drawing, {onNone: Function.constant(0), onSome: found => found.board.first}),
			range: screen.range
		},
		view: state =>
			Option.match(drawing, {
				onNone: () =>
					BoardPage(
						h,
						DeployHeader(h, screen, NONE, true),
						Boolean.match(screen.loading || screen.historyLoading, {
							onFalse: () => [
								...Status(h, screen),
								screen.historyStatus === undefined &&
									screen.listStatus === undefined &&
									BoardNote(h, 'empty', 'No readings')
							],
							onTrue: () => BoardNote(h, 'loading', 'Loading…')
						})
					),
				onSome: found => {
					const index = pipe(
						Option.fromUndefinedOr(state.slot),
						Option.flatMap(slot => indexOf(found.board, slot)),
						Option.getOrElse(() => found.board.peak)
					)
					const moment = Option.flatten(Option.fromUndefinedOr(found.board.moments[index]))
					const services = servicesAt(found.board, index)
					const shown = [
						{
							label: 'CPU',
							value: pipe(
								moment,
								Option.flatMap(read => read.cpu),
								Option.match({onNone: Function.constant('—'), onSome: cpuLabel})
							)
						},
						{
							label: 'RAM',
							value: pipe(
								moment,
								Option.flatMap(read => read.memory),
								Option.match({onNone: Function.constant('—'), onSome: memoryLabel})
							)
						},
						{
							label: 'Disk',
							value: pipe(
								moment,
								Option.flatMap(read => read.storageFill),
								Option.match({
									onNone: Function.constant('—'),
									onSome: fill =>
										storageLabel((fill * Number.sumAll(Array.map(found.history.disks, disk => disk.total))) / GIB)
								})
							)
						}
					]
					return BoardPage(h, DeployHeader(h, screen, shown, true), [
						...Status(h, screen),
						BoardPanel(
							h,
							'machine',
							MirrorChart(h, {
								down: found.chart.machine.down,
								height: 'clamp(200px, 30dvh, 520px)',
								label: `${screen.machine?.name ?? 'Machine'} CPU and memory, last ${screen.range}`,
								moment: {
									index,
									text: `${momentLabel(found.board, screen.range, index)}: ${pipe(
										shown,
										Array.map(figure => `${figure.label} ${figure.value}`),
										Array.join(', ')
									)}`
								},
								scale: {
									down: {name: 'RAM', scale: memoryLabel(found.chart.machine.memoryScale)},
									up: {name: 'CPU', scale: '100%'}
								},
								slots: found.board.moments.length,
								ticks: found.ticks,
								up: found.chart.machine.up,
								watch: state.watch
							})
						),
						Array.isReadonlyArrayEmpty(Array.getSomes(found.board.moments)) &&
							BoardNote(h, 'empty', `No readings in the last ${screen.range}`),
						!Array.isReadonlyArrayEmpty(Array.getSomes(found.board.moments)) &&
							Array.isReadonlyArrayEmpty(services) &&
							BoardNote(h, 'idle', `No service was busy in the last ${screen.range}`),
						BoardCells(
							h,
							Array.map(services, use => {
								const service = serviceOf(screen.rows, found.labels, use.id)
								const color = found.textOf(use.id)
								return BoardCell(h, {
									chart: MirrorChart(h, {
										down: found.chart.rows[use.id]?.down ?? [],
										height: '48px',
										label: `${service.name} CPU and memory`,
										slots: found.board.moments.length,
										ticks: [],
										up: found.chart.rows[use.id]?.up ?? [],
										watch: state.watch
									}),
									figures: [
										h.b
											.key('cpu')
											.style({'--tint': color})
											.children(
												Boolean.match(use.cpuRead, {onFalse: Function.constant('—'), onTrue: () => cpuLabel(use.cpu)})
											),
										h.span
											.key('memory')
											.children(
												Boolean.match(use.read, {
													onFalse: Function.constant('—'),
													onTrue: () => memoryLabel(use.memory)
												})
											)
									],
									key: use.id,
									name: Option.match(service.item, {
										onNone: () => h.span.children(service.name),
										onSome: item =>
											screen.selection
												.select(RowLink(h, screen.href(item.id)), ROW_OPEN, item.id)
												.attr('title', service.name)
												.children(service.name)
									}),
									tile: LogoTile(h, {
										...markOf(service.name, Option.getOrUndefined(service.item)),
										symbol: symbolOf(service.name),
										tint: color
									})
								})
							})
						)
					])
				}
			})
	})
}

// What the machine's row opens: its disk and load, and what its history said about itself.
export function machineRows(host: WebHost, screen: DeployScreen, ui: WebUi) {
	if (screen.machine === undefined) return undefined
	return [
		...pipe(
			Option.fromUndefinedOr(screen.historyStatus),
			Option.filter(status => !status.retry),
			Option.map(status => ui.notice(host, status.text)),
			Option.toArray
		),
		...webSection(host, ui, 'details', 'Details', [
			ui.row(host, {
				active: false,
				item: {id: 'Disk', line: screen.machine.disk, title: 'Disk used'},
				trailing: ui.metric(host, {
					trend: {duration: screen.duration, hue: 'deploy', now: screen.now, readings: screen.machine.diskReadings},
					value: pipe(
						screen.machine.diskReadings,
						Array.last,
						Option.flatMap(reading => reading.value),
						Option.match({onNone: Function.constant('—'), onSome: cpuPercentOf})
					),
					wide: true
				})
			}),
			...Array.map(load('Load', screen.load), entry =>
				ui.row(host, {
					active: false,
					item: {id: entry.label, line: entry.line ?? '', title: entry.label, trailing: entry.value}
				})
			)
		])
	]
}
