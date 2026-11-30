import {Array, Boolean, Function, Number, Option, Order, Predicate, String, pipe} from 'effect'

import type {PaneLeaf, Selection} from '@deslop/components/model'
import {styles} from '@deslop/components/styles'

import type {DeployScreen} from '#app'
import type {DeployUi, SheetCommon} from '#view'

import {artwork} from './artwork.gen.ts'
import type {InventoryItem, Process} from './contract.ts'
import {SECTIONS, menuItems} from './screen.ts'
import {workloadName} from './shared.ts'

import {sheetBody} from '#exposures/view.ts'
import {MACHINE} from '#machine/screen.ts'
import {group, load} from '#machine/view.ts'
import type {Fact} from '#machine/view.ts'
import {historyChart, historyNotices} from '#metrics/view.ts'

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
			select: screen.selection.select,
			...Boolean.match(app.job, {
				onFalse: () => ({
					trailing: ui.metric(host, {
						leading: Option.getOrUndefined(
							pipe(
								app.readings,
								Option.liftPredicate(values => roomy && Array.isReadonlyArrayNonEmpty(values)),
								Option.map(values => ui.sparkline(host, values, screen.now))
							)
						),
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
		select: screen.selection.select,
		trailing: ui.metric(host, {
			leading: Boolean.match(roomy, {
				onFalse: Function.constUndefined,
				onTrue: () => ui.sparkline(host, machine.readings, screen.now)
			}),
			value: machine.cpu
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
			onSome: machine => group(host, ui, 'machine', '', [machineRow(host, screen, machine, active, roomy, ui)])
		}),
		...group(host, ui, 'problems', '', Array.map(problems, row)),
		...Array.flatMap(SECTIONS, title => group(host, ui, title, title, Array.map(sections[title] ?? [], row)))
	]
	if (screen.listStatus !== undefined) return [...rows, ui.notice(host, screen.listStatus, screen.retry)]
	if (Array.isReadonlyArrayEmpty(screen.list)) return [...rows, ui.notice(host, 'No apps')]
	return rows
}

function fact<H, C, S>(host: H, ui: DeployUi<H, C, S>, entry: Fact) {
	return ui.row(host, {
		active: false,
		item: {id: entry.label, line: entry.line ?? '', title: entry.label, trailing: entry.value}
	})
}

// An app's detail pane: its mark, name and state, history, facts and sites, processes and jobs.
export function appRows<H, C, S>(
	host: H,
	screen: DeployScreen,
	app: NonNullable<DeployScreen['detail']>,
	ui: DeployUi<H, C, S>
) {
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
		ui.headline(host, {
			dot: app.status,
			lead: cover(host, ui, app.item, 56),
			line: pipe(app.subtitle, Option.liftPredicate(String.isNonEmpty), Option.getOrUndefined),
			title: app.name
		}),
		...pipe(
			app,
			Option.liftPredicate(detail => detail.charted),
			Option.map(detail => historyChart(host, screen, ui, detail.readings, detail.restarts)),
			Option.toArray
		),
		...historyNotices(host, screen, ui),
		...group(host, ui, 'details', 'Details', [
			...Array.map(facts, entry => fact(host, ui, entry)),
			...Array.map(app.exposures, site => {
				const address = ui.site(host, site, url => (element, event) => screen.openUrl(element, event, url))
				return ui.row(host, {
					active: false,
					item: {id: site.id, line: '', title: 'Site'},
					trailing: Option.match(site.reach, {
						onNone: () => address,
						onSome: reach =>
							ui.view(
								host,
								{
									style: {
										...styles.titleLine,
										flexShrink: 1,
										flexWrap: 'wrap',
										justifyContent: 'flex-end',
										maxWidth: '85%',
										overflowWrap: 'anywhere'
									}
								},
								[address, ui.caption(host, reach)]
							)
					})
				})
			})
		]),
		...group(
			host,
			ui,
			'processes',
			'Processes',
			Array.map(app.processes, process =>
				ui.row(host, {
					active: false,
					item: {id: process.key, line: process.line ?? '', title: process.label, trailing: process.value},
					trailing: ui.metric(host, {leading: ui.bar(host, process.proportion), value: process.value})
				})
			)
		),
		...group(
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
	return {
		...common,
		actions: pipe(
			dialog,
			Predicate.isTagged('Stop'),
			Boolean.match({
				onFalse: () => ui.view(host, {}, []),
				onTrue: () => [
					ui.button(host, {disabled: dialog.pending, label: 'Cancel', press: screen.dismiss}),
					ui.button(host, {
						destructive: true,
						disabled: dialog.pending,
						label: Boolean.match(dialog.pending, {
							onFalse: Function.constant('Stop'),
							onTrue: Function.constant('Stopping…')
						}),
						press: screen.confirm
					})
				]
			})
		),
		body: sheetBody(
			host,
			ui,
			dialog.label,
			pipe(
				dialog,
				Predicate.isTagged('Logs'),
				Boolean.match({onFalse: () => ui.paragraph(host, dialog.text, true), onTrue: () => ui.logs(host, dialog.text)})
			)
		),
		height: pipe(
			dialog,
			Predicate.isTagged('Logs'),
			Boolean.match({onFalse: Function.constant(ui.regularSheetHeight), onTrue: Function.constant(0.72)})
		)
	}
}
