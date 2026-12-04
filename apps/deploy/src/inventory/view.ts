import {Match, Array, Boolean, DateTime, Function, Number, Option, Order, Predicate, String, pipe} from 'effect'

import {axisPosition, restartPositions} from '@deslop/components/chart'
import {destructiveConfirmation, sectionRows} from '@deslop/components/components'
import type {PaneLeaf, Selection} from '@deslop/components/model'
import {styles, palettes} from '@deslop/components/styles'

import type {DeployScreen} from '#app'
import type {DeployUi, SheetCommon} from '#view'

import {artwork} from './artwork.gen.ts'
import type {InventoryItem, Process} from './contract.ts'
import {SECTIONS} from './screen.ts'
import {itemOwner, workloadName} from './shared.ts'

import {menuItems} from '#app-detail/screen.ts'
import {serviceFacts} from '#app-detail/view.ts'
import {MACHINE} from '#machine/screen.ts'
import {historyChart, historyNotices, workloadCharts} from '#metrics/view.ts'

const appMarks: Readonly<Record<string, string>> = {
	auth: artwork.auth,
	deploy: artwork.deploy,
	gateway: artwork.gateway,
	opm: artwork.opm,
	portfolio: artwork.portfolio,
	scope: artwork.scope,
	stash: artwork.stash,
	trips: artwork.trips
}

const brands = [
	{pale: true, pattern: /\bt3code\b/u, source: artwork.t3Light},
	{pale: true, pattern: /\b(?:node|nodejs)(?:-MainThread)?\b/iu, source: artwork.nodejs},
	{pale: false, pattern: /\bbun(?:\.native)?\b/u, source: artwork.bun},
	{pale: false, pattern: /\b(?:postgres|postgresql|postmaster)\b/u, source: artwork.postgresql},
	{pale: false, pattern: /\bredis(?:-server)?\b/u, source: artwork.redis},
	{pale: false, pattern: /\b(?:docker|dockerd|containerd)\b/u, source: artwork.docker},
	{pale: false, pattern: /\b(?:vp|vite)\b/u, source: artwork.vite},
	{pale: true, pattern: /\bturbo\b/u, source: artwork.turborepoIconDark},
	{pale: false, pattern: /\besbuild\b/u, source: artwork.esbuild},
	{pale: false, pattern: /\bcloudflared\b/u, source: artwork.cloudflare}
]

const PROCESS_FIGURE = {...styles.titleLine, justifyContent: 'flex-end' as const}

function cover<H, C, S>(host: H, ui: DeployUi<H, C, S>, item: InventoryItem, size?: number) {
	const name = workloadName(item)
	const app = appMarks[Array.headNonEmpty(String.split(name, /[ -]/u))]
	if (app !== undefined) return ui.chip(host, {image: {pixel: true, source: app}, size})
	const process = pipe(
		item.processes,
		Option.getOrElse(Array.empty<Process>),
		Array.match({
			onEmpty: Function.constant(''),
			onNonEmpty: entries =>
				Array.max(
					entries,
					Order.mapInput(Number.Order, (entry: Process) => entry.memory)
				).name
		})
	)
	const source = pipe(
		brands,
		Array.findFirst(candidate => candidate.pattern.test(`${name} ${process}`)),
		// A white mark needs a dark backing on a light chip; the backing clears in dark mode.
		Option.map(entry =>
			Boolean.match(entry.pale, {
				onFalse: () => entry.source,
				onTrue: () =>
					`data:image/svg+xml;charset=utf-8,${encodeURIComponent(
						`<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48"><style>:root{color-scheme:light dark}rect{fill:light-dark(${palettes.light.ink},transparent)}</style><rect width="48" height="48" rx="10"/><image href="${entry.source}" width="48" height="48" preserveAspectRatio="xMidYMid meet"/></svg>`
					)}`
			})
		),
		Option.getOrUndefined
	)

	return ui.chip(host, {
		...Option.match(Option.fromUndefinedOr(source), {
			onNone: () => ({text: '›_'}),
			onSome: image => ({image: {pixel: false, source: image}})
		}),
		size
	})
}

type ListApp = DeployScreen['list'][number]

export function filteredInventory(screen: DeployScreen, filter: {matches: (text: string) => boolean; value: string}) {
	return {
		...screen,
		list: Array.filter(screen.list, app => filter.matches(`${app.item.name} ${app.title} ${app.line}`)),
		machine: Option.getOrUndefined(
			Option.filter(Option.fromUndefinedOr(screen.machine), machine => filter.matches(machine.name))
		),
		searching: String.isNonEmpty(String.trim(filter.value))
	}
}

function rowActions(screen: DeployScreen, app: ListApp) {
	return Option.getOrUndefined(
		Option.map(app.menu, menu => ({
			choose: screen.choose,
			items: menuItems(menu),
			swipe: Option.getOrUndefined(menu.swipe)
		}))
	)
}

// The worker's tile: its CPU and memory, and its trend where the row has the room.

export function listRows<H, C, S>(
	host: H,
	screen: DeployScreen & {readonly searching?: boolean},
	active: Selection['id'],
	roomy: boolean,
	ui: DeployUi<H, C, S>
) {
	function row(app: ListApp) {
		return ui.row(host, {
			actions: rowActions(screen, app),
			active: app.id === active,
			cover: cover(host, ui, app.item),
			item: app,
			motionKey: app.id,
			select: screen.selection.select,
			status: Boolean.match(app.problem === undefined && app.item.running && !app.job, {
				onFalse: Function.constUndefined,
				onTrue: () => ({label: 'Running', presentation: 'led', tone: 'success'})
			}),
			...Boolean.match(app.job, {
				onFalse: () => ({
					trailing: ui.metric(host, {
						trend: {duration: screen.duration, now: screen.now, readings: app.readings},
						value: app.trailing,
						wide: roomy
					})
				}),
				onTrue: () => ({})
			})
		})
	}
	const problems = Array.filter(screen.list, app => app.item.health !== 'quiet')
	const sections = pipe(
		screen.list,
		Array.filter(app => app.item.health === 'quiet'),
		Array.groupBy(app => app.section)
	)
	const rows = [
		...Option.match(Option.fromUndefinedOr(screen.machine), {
			onNone: Array.empty<PaneLeaf<C>>,
			onSome: machine =>
				sectionRows(host, ui, 'machine', '', [
					ui.row(host, {
						active: active === MACHINE,
						cover: ui.chip(host, {symbol: 'cpu'}),
						item: {id: MACHINE, line: machine.memory, title: machine.name, trailing: machine.cpu},
						motionKey: MACHINE,
						select: screen.selection.select,
						trailing: ui.metric(host, {
							trend: {duration: screen.duration, now: screen.now, readings: machine.readings},
							value: machine.cpu,
							wide: roomy
						})
					})
				])
		}),
		...sectionRows(host, ui, 'problems', '', Array.map(problems, row)),
		...Array.flatMap(SECTIONS, title => sectionRows(host, ui, title, title, Array.map(sections[title] ?? [], row)))
	]
	if (Array.isReadonlyArrayEmpty(screen.list)) {
		if (screen.machine !== undefined) return rows
		return [
			...rows,
			ui.notice(
				host,
				Boolean.match(screen.searching === true, {
					onFalse: Function.constant('No apps'),
					onTrue: Function.constant('No matches')
				})
			)
		]
	}
	return rows
}

export function appHeading<H, C, S>(host: H, ui: DeployUi<H, C, S>, app: NonNullable<DeployScreen['detail']>) {
	const pill =
		ui.detailStatus === true &&
		(app.status !== undefined || (ui.machineTable === undefined && app.item.running)) &&
		!app.scheduled &&
		String.isNonEmpty(app.state)
	const subtitle = pipe(
		[
			app.subtitle,
			Boolean.match(pill || (ui.machineTable !== undefined && app.item.running && app.status === undefined), {
				onFalse: () => app.state,
				onTrue: Function.constant('')
			}),
			app.request ?? ''
		],
		Array.filter(String.isNonEmpty),
		Array.join(' · ')
	)

	return {
		badge: Boolean.match(pill, {
			onFalse: Function.constUndefined,
			onTrue: () => ui.status(host, {label: app.state, presentation: 'pill', tone: app.status ?? 'success'})
		}),
		leading: cover(host, ui, app.item, 56),
		subtitle: Option.getOrUndefined(Option.liftPredicate(subtitle, String.isNonEmpty)),
		title: app.name
	}
}

// An app's detail pane: history, facts and sites, processes and jobs.
export function appRows<H, C, S>(
	host: H,
	screen: DeployScreen,
	app: NonNullable<DeployScreen['detail']>,
	ui: DeployUi<H, C, S>
) {
	const details = serviceFacts(host, screen, ui, app)
	const compact = Boolean.match(app.charted, {onFalse: Function.constUndefined, onTrue: () => ui.processHistory})
	const now = screen.now
	const restarts = restartPositions(app.restarts, now).length
	const marks = Boolean.match(restarts > 1, {
		onFalse: () =>
			Boolean.match(restarts === 1, {
				onFalse: Function.constant(''),
				onTrue: Function.constant(' · 1 service restart')
			}),
		onTrue: () => ` · ${restarts} service restarts`
	})
	const charts = pipe(
		app,
		Option.liftPredicate(detail => detail.charted),
		Option.map(detail => historyChart(host, screen, ui, detail.readings, detail.restarts)),
		Option.toArray
	)
	const processes = Array.map(app.processes, process => {
		const readings = process.readings ?? []
		const measured = Array.some(
			readings,
			reading =>
				Option.isSome(reading.value) && axisPosition(reading.time, now) > 0 && DateTime.isLessThan(reading.from, now)
		)
		return {
			cpu: process.cpu,
			depth: process.depth,
			id: process.key,
			line: process.line,
			memory: process.memory,
			title: process.label,
			trend: ui.sparkline(host, {
				marks: {
					label: pipe(
						Match.value(process.readings),
						Match.when(undefined, Function.constant('History grouped by executable')),
						Match.when(
							() => measured,
							() => `CPU history · Last hour${marks}`
						),
						Match.when(
							() => !app.processHistoryAvailable,
							() => `CPU history unavailable${marks}`
						),
						Match.orElse(() => `No CPU readings in the last hour${marks}`)
					),
					restarts: Boolean.match(process.readings === undefined, {
						onFalse: () => app.restarts,
						onTrue: Array.empty<DateTime.Utc>
					})
				},
				now,
				readings
			})
		}
	})
	return [
		...Option.toArray(
			Option.map(Option.fromUndefinedOr(compact), draw =>
				draw(host, {
					app: app.item.id,
					...(app.processHistory !== undefined && {history: app.processHistory}),
					...(screen.machine?.history !== undefined && {machine: screen.machine.history}),
					name: screen.machine?.name ?? 'Machine',
					now,
					range: screen.range,
					rows: Array.dedupeWith(app.processes, (left, right) => left.track === right.track)
				})
			)
		),
		...Boolean.match(ui.machineTable === undefined && compact === undefined, {
			onFalse: Array.empty<PaneLeaf<C>>,
			onTrue: () =>
				Array.flatMap(charts, chart => {
					if (ui.rangeControl === undefined) return [chart]
					return [chart, ui.rangeControl(host)]
				})
		}),
		...Boolean.match(app.charted && !screen.historyLoading && ui.machineTable === undefined && compact === undefined, {
			onFalse: () => [],
			onTrue: () => workloadCharts(host, screen, ui, itemOwner(app.item))
		}),
		...historyNotices(host, screen, ui),
		...details.before,
		...Boolean.match(ui.machineTable === undefined || compact !== undefined, {
			onFalse: () => charts,
			onTrue: Array.empty<PaneLeaf<C>>
		}),
		...sectionRows(
			host,
			ui,
			'processes',
			'Processes · Last hour',
			Boolean.match(compact !== undefined, {
				onFalse: () =>
					Option.match(Option.fromUndefinedOr(ui.processTable), {
						onNone: () =>
							Array.map(processes, process =>
								ui.row(host, {
									active: false,
									depth: process.depth,
									item: {id: process.id, line: process.line, title: process.title},
									trailing: ui.view(host, {style: styles.titleLine}, [
										ui.view(host, {style: {...PROCESS_FIGURE, width: 62}}, [ui.metric(host, {value: process.cpu})]),
										ui.view(host, {style: {...PROCESS_FIGURE, width: 64}}, [ui.metric(host, {value: process.memory})]),
										process.trend
									])
								})
							),
						onSome: table =>
							Array.match(processes, {onEmpty: Array.empty<PaneLeaf<C>>, onNonEmpty: rows => [table(host, rows)]})
					}),
				onTrue: Array.empty<PaneLeaf<C>>
			})
		),
		...details.after,
		...sectionRows(
			host,
			ui,
			'jobs',
			'Jobs',
			Array.map(app.jobs, job =>
				ui.row(host, {
					actions: rowActions(screen, job),
					active: false,
					cover: cover(host, ui, job.item),
					item: job,
					select: screen.selection.select
				})
			)
		)
	]
}

// The sheet that shows an app's logs or why an action failed.
export function actionSheet<H, C, S>(
	host: H,
	screen: DeployScreen,
	ui: DeployUi<H, C, S>,
	dialog: Exclude<NonNullable<DeployScreen['dialog']>, {readonly _tag: 'Expose'}>,
	common: SheetCommon<C>
) {
	if (Predicate.isTagged(dialog, 'Stop')) {
		return {
			...common,
			...destructiveConfirmation(host, ui, {
				action: 'Stop',
				confirm: screen.confirm,
				dismiss: common.dismiss,
				label: common.label,
				message: dialog.text,
				pending: dialog.pending,
				pendingLabel: 'Stopping…'
			}),
			height: ui.regularSheetHeight
		}
	}
	return {
		...common,
		actions: ui.view(host, {}, []),
		body: pipe(
			dialog,
			Predicate.isTagged('Logs'),
			Boolean.match({onFalse: () => ui.paragraph(host, dialog.text, true), onTrue: () => ui.logs(host, dialog.text)})
		),
		height: pipe(
			dialog,
			Predicate.isTagged('Logs'),
			Boolean.match({onFalse: Function.constant(ui.regularSheetHeight), onTrue: Function.constant(0.72)})
		)
	}
}
