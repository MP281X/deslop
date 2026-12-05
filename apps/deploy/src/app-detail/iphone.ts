import {Array, Boolean, Option, String, pipe} from 'effect'

import type {DeployScreen} from '#app'

import {tracesSite} from './screen.ts'

import type {InventoryItem} from '#inventory/contract.ts'
import {rowActions} from '#inventory/iphone.ts'
import {load} from '#machine/screen.ts'
import type {Fact} from '#machine/screen.ts'
import {historyNotices, phoneSection} from '#metrics/iphone.ts'
import type {PhoneHost, PhoneLeaf, PhoneUi} from '#metrics/iphone.ts'

// The service named in the title, with its state and last restart beneath.
export function appHeading(app: NonNullable<DeployScreen['detail']>, tile: PhoneLeaf) {
	return {
		leading: tile,
		subtitle: pipe(
			[String.capitalize(app.state), app.lastRestart ?? '', app.subtitle, app.request ?? ''],
			Array.filter(String.isNonEmpty),
			Array.join(' · '),
			Option.liftPredicate(String.isNonEmpty),
			Option.getOrUndefined
		),
		title: app.name
	}
}

// An app's detail pane: its last hour, facts and sites, and jobs.
export function appRows(
	host: PhoneHost,
	screen: DeployScreen,
	app: NonNullable<DeployScreen['detail']>,
	ui: PhoneUi,
	tile: (item: InventoryItem) => PhoneLeaf
) {
	return [
		// The last hour's memory, CPU and processes, the one chart in every pose: a skeleton while its read loads, a note when it fails.
		...Boolean.match(app.charted, {
			onFalse: Array.empty<PhoneLeaf>,
			onTrue: () => {
				if (screen.appLoading) return [ui.skeleton(host)]
				if (screen.appFailed) return [ui.notice(host, 'Couldn’t load process history')]
				return [
					ui.processHistory(host, {
						app: app.item.id,
						...(app.processHistory !== undefined && {history: app.processHistory}),
						...(screen.machine?.history !== undefined && {machine: screen.machine.history}),
						name: screen.machine?.name ?? 'Machine',
						now: screen.now,
						range: screen.range,
						rows: Array.dedupeWith(app.processes, (left, right) => left.track === right.track)
					})
				]
			}
		}),
		...historyNotices(host, screen, ui),
		...phoneSection(host, ui, 'details', 'Details', [
			...Option.toArray(
				Option.map(tracesSite(app, screen.range), site =>
					ui.row(host, {
						active: false,
						item: {id: 'scope', line: '', title: 'Scope'},
						trailing: ui.site(
							host,
							site,
							() => (element, event) => screen.openUrl(element, event, `scope://${site.path}`)
						)
					})
				)
			),
			...Array.map(
				[
					...Boolean.match(app.scheduled, {
						onFalse: () => [
							{label: 'Memory', value: app.memory},
							{label: 'CPU', value: app.cpu}
						],
						onTrue: () => []
					}),
					...app.facts,
					...load(`${screen.machine?.name ?? 'Machine'} load`, screen.load)
				] satisfies readonly Fact[],
				(entry: Fact) =>
					ui.row(host, {
						active: false,
						item: {id: entry.label, line: entry.line ?? '', title: entry.label, trailing: entry.value}
					})
			),
			...Array.map(app.exposures, site =>
				ui.row(host, {
					active: false,
					item: {id: site.id, line: '', title: 'Site'},
					trailing: ui.site(host, site, url => (element, event) => screen.openUrl(element, event, url))
				})
			)
		]),
		...phoneSection(
			host,
			ui,
			'jobs',
			'Jobs',
			Array.map(app.jobs, job =>
				ui.row(host, {
					actions: rowActions(screen, job),
					active: false,
					cover: tile(job.item),
					item: job,
					select: screen.selection.select
				})
			)
		)
	]
}
