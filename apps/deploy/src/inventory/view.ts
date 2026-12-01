import {Array, Boolean, DateTime, Function, Number, Option, Order, Predicate, String, pipe} from 'effect'

import {axisPosition, restartPositions} from '@deslop/components/chart'
import {destructiveConfirmation, sectionRows} from '@deslop/components/components'
import type {PaneLeaf, Selection} from '@deslop/components/model'
import {styles} from '@deslop/components/styles'

import type {DeployScreen} from '#app'
import {scopePath} from '#reads'
import type {DeployUi, SheetCommon} from '#view'

import {artwork} from './artwork.gen.ts'
import {ItemId} from './contract.ts'
import type {InventoryItem, Process} from './contract.ts'
import {SECTIONS, menuItems} from './screen.ts'
import {itemOwner, workloadName} from './shared.ts'

import {MACHINE} from '#machine/screen.ts'
import {load} from '#machine/view.ts'
import type {Fact} from '#machine/view.ts'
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
	{pattern: /\bt3code\b/u, source: artwork.t3Light},
	{pattern: /\b(?:node|nodejs)(?:-MainThread)?\b/iu, source: artwork.nodejs},
	{pattern: /\bbun(?:\.native)?\b/u, source: artwork.bun},
	{pattern: /\b(?:postgres|postgresql|postmaster)\b/u, source: artwork.postgresql},
	{pattern: /\bredis(?:-server)?\b/u, source: artwork.redis},
	{pattern: /\b(?:docker|dockerd|containerd)\b/u, source: artwork.docker},
	{pattern: /\b(?:vp|vite)\b/u, source: artwork.vite},
	{pattern: /\bturbo\b/u, source: artwork.turborepoIconDark},
	{pattern: /\besbuild\b/u, source: artwork.esbuild},
	{pattern: /\bcloudflared\b/u, source: artwork.cloudflare}
]

const PROCESS_FIGURE = {...styles.titleLine, justifyContent: 'flex-end' as const}

function artworkOf(item: InventoryItem) {
	const name = workloadName(item)

	const app = appMarks[Array.headNonEmpty(String.split(name, /[ -]/u))]
	if (app !== undefined) return {pixel: true, source: app}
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
	return {
		pixel: false,
		source: pipe(
			brands,
			Array.findFirst(candidate => candidate.pattern.test(`${name} ${process}`)),
			Option.map(entry => entry.source),
			Option.getOrUndefined
		)
	}
}

function cover<H, C, S>(host: H, ui: DeployUi<H, C, S>, item: InventoryItem, size?: number) {
	const art = artworkOf(item)
	return ui.chip(host, {
		...Option.match(Option.fromUndefinedOr(art.source), {
			onNone: () => ({text: '›_'}),
			onSome: source => ({image: {pixel: art.pixel, source}})
		}),
		size
	})
}

type ListApp = DeployScreen['list'][number]

function rowActions(screen: DeployScreen, app: ListApp) {
	return Option.getOrUndefined(
		Option.map(app.menu, menu => ({
			choose: screen.choose,
			items: menuItems(menu),
			swipe: Option.getOrUndefined(menu.swipe)
		}))
	)
}

function appRow<H, C, S>(
	host: H,
	screen: DeployScreen,
	active: Selection['id'],
	roomy: boolean,
	ui: DeployUi<H, C, S>
) {
	return (app: ListApp) =>
		ui.row(host, {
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

// The worker's tile: its CPU and memory, and its trend where the row has the room.
function machineRow<H, C, S>(
	host: H,
	screen: DeployScreen,
	machine: NonNullable<DeployScreen['machine']>,
	active: Selection['id'],
	roomy: boolean,
	ui: DeployUi<H, C, S>
) {
	return ui.row(host, {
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
}

export function listRows<H, C, S>(
	host: H,
	screen: DeployScreen,
	active: Selection['id'],
	roomy: boolean,
	ui: DeployUi<H, C, S>
) {
	const row = appRow(host, screen, active, roomy, ui)
	const problems = Array.filter(screen.list, app => app.item.health !== 'quiet')
	const sections = pipe(
		screen.list,
		Array.filter(app => app.item.health === 'quiet'),
		Array.groupBy(app => app.section)
	)
	const rows = [
		...Option.match(Option.fromUndefinedOr(screen.machine), {
			onNone: Array.empty<PaneLeaf<C>>,
			onSome: machine => sectionRows(host, ui, 'machine', '', [machineRow(host, screen, machine, active, roomy, ui)])
		}),
		...sectionRows(host, ui, 'problems', '', Array.map(problems, row)),
		...Array.flatMap(SECTIONS, title => sectionRows(host, ui, title, title, Array.map(sections[title] ?? [], row)))
	]
	if (Array.isReadonlyArrayEmpty(screen.list)) return [...rows, ui.notice(host, 'No apps')]
	return rows
}

function fact<H, C, S>(host: H, ui: DeployUi<H, C, S>, entry: Fact) {
	return ui.row(host, {
		active: false,
		item: {id: entry.label, line: entry.line ?? '', title: entry.label, trailing: entry.value}
	})
}

export function appHeading<H, C, S>(host: H, ui: DeployUi<H, C, S>, app: NonNullable<DeployScreen['detail']>) {
	const pill =
		ui.detailStatus === true &&
		(app.item.running || app.status !== undefined) &&
		!app.scheduled &&
		String.isNonEmpty(app.state)
	const subtitle = pipe(
		[app.subtitle, Boolean.match(pill, {onFalse: () => app.state, onTrue: Function.constant('')}), app.request ?? ''],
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

function processes<H, C, S>(
	host: H,
	ui: DeployUi<H, C, S>,
	now: DateTime.Utc,
	app: NonNullable<DeployScreen['detail']>
) {
	const restarts = restartPositions(app.restarts, now).length
	const marks = Boolean.match(restarts > 1, {
		onFalse: () =>
			Boolean.match(restarts === 1, {
				onFalse: Function.constant(''),
				onTrue: Function.constant(' · 1 service restart')
			}),
		onTrue: () => ` · ${restarts} service restarts`
	})
	return sectionRows(
		host,
		ui,
		'processes',
		'Processes · Last hour',
		Array.map(app.processes, process => {
			const readings = process.readings ?? []
			const measured = Array.some(
				readings,
				reading =>
					Option.isSome(reading.value) && axisPosition(reading.time, now) > 0 && DateTime.isLessThan(reading.from, now)
			)
			function traceLabel() {
				if (process.readings === undefined) return 'History grouped by executable'
				if (measured) return `CPU history · Last hour${marks}`
				if (!app.processHistoryAvailable) return `CPU history unavailable${marks}`
				return `No CPU readings in the last hour${marks}`
			}
			return ui.row(host, {
				active: false,
				depth: process.depth,
				item: {id: process.key, line: process.line, title: process.label},
				trailing: ui.view(host, {style: styles.titleLine}, [
					ui.view(host, {style: {...PROCESS_FIGURE, width: 62}}, [ui.metric(host, {value: process.cpu})]),
					ui.view(host, {style: {...PROCESS_FIGURE, width: 64}}, [ui.metric(host, {value: process.memory})]),
					ui.sparkline(host, {
						marks: {
							label: traceLabel(),
							restarts: Boolean.match(process.readings === undefined, {
								onFalse: () => app.restarts,
								onTrue: Array.empty<DateTime.Utc>
							})
						},
						now,
						readings
					})
				])
			})
		})
	)
}

// An app's detail pane: history, facts and sites, processes and jobs.
export function appRows<H, C, S>(
	host: H,
	screen: DeployScreen,
	app: NonNullable<DeployScreen['detail']>,
	ui: DeployUi<H, C, S>
) {
	const scope = scopePath(app.item, screen.range)
	const facts = [
		...Boolean.match(app.scheduled, {
			onFalse: () => [
				{label: 'Memory', value: app.memory},
				{label: 'CPU', value: app.cpu}
			],
			onTrue: () => []
		}),
		...app.facts,
		...load(`${screen.machine?.name ?? 'Machine'} load`, screen.load)
	]
	return [
		...pipe(
			app,
			Option.liftPredicate(detail => detail.charted),
			Option.map(detail => historyChart(host, screen, ui, detail.readings, detail.restarts)),
			Option.toArray
		),
		...Boolean.match(app.charted && !screen.historyLoading, {
			onFalse: () => [],
			onTrue: () => workloadCharts(host, screen, ui, itemOwner(app.item))
		}),
		...historyNotices(host, screen, ui),
		...sectionRows(host, ui, 'details', 'Details', [
			...Option.toArray(
				Option.map(scope, path =>
					ui.row(host, {
						active: false,
						item: {id: 'scope', line: '', title: 'Scope'},
						trailing: ui.site(
							host,
							{
								id: ItemId.make('traces'),
								label: 'Traces',
								line: undefined,
								status: undefined,
								url: `https://scope.mp281x.xyz${path}`
							},
							() => (element, event) => screen.openUrl(element, event, `scope://${path}`)
						)
					})
				)
			),
			...Array.map(facts, entry => fact(host, ui, entry)),
			...Array.map(app.exposures, site =>
				ui.row(host, {
					active: false,
					item: {id: site.id, line: '', title: 'Site'},
					trailing: ui.site(host, site, url => (element, event) => screen.openUrl(element, event, url))
				})
			)
		]),
		...processes(host, ui, screen.now, app),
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
