import {Array, Function, Option, String, pipe} from 'effect'

import type {DeployScreen} from '#app'

import {tracesSite} from './screen.ts'

import type {InventoryItem} from '#inventory/contract.ts'
import {rowActions} from '#inventory/iphone.ts'
import type {Fact} from '#machine/screen.ts'
import {historyNotices, phoneSection} from '#metrics/iphone.ts'
import type {PhoneHost, PhoneLeaf, PhoneUi} from '#metrics/iphone.ts'

// The service named in the title, with its state and last restart beneath.
export function appHeading(app: NonNullable<DeployScreen['detail']>, tile: PhoneLeaf) {
	return {
		leading: tile,
		subtitle: pipe(
			[
				String.capitalize(app.state),
				app.lastRestart ?? '',
				app.subtitle,
				Option.getOrElse(app.request, Function.constant(''))
			],
			Array.filter(String.isNonEmpty),
			Array.join(' · '),
			Option.liftPredicate(String.isNonEmpty),
			Option.getOrUndefined
		),
		title: app.name
	}
}

// The last hour's memory, CPU and processes, the one chart in every pose: a skeleton while its read loads, a note when it fails.
function appChart(host: PhoneHost, screen: DeployScreen, app: NonNullable<DeployScreen['detail']>, ui: PhoneUi) {
	if (!app.charted) return []
	if (screen.appLoading) return [ui.skeleton(host)]
	if (screen.appFailed) return [ui.notice(host, 'Couldn’t load process history', Option.none())]
	return [
		ui.processHistory(host, {
			app: app.item.id,
			focus: app.focus?.track,
			history: Option.getOrUndefined(app.processHistory),
			now: screen.now,
			range: screen.range,
			rows: Array.dedupeWith(app.processes, (left, right) => left.track === right.track),
			select: screen.focusProcess
		})
	]
}

// An app's detail pane: its last hour, facts and sites, and jobs; a process picked in its tree is charted alone.
export function appRows(
	host: PhoneHost,
	screen: DeployScreen,
	app: NonNullable<DeployScreen['detail']>,
	ui: PhoneUi,
	tile: (item: InventoryItem) => PhoneLeaf
) {
	return [
		...appChart(host, screen, app, ui),
		...historyNotices(host, screen, ui),
		...phoneSection(host, ui, 'details', 'Details', [
			...Option.toArray(
				Option.map(tracesSite(app, screen.range), site =>
					ui.row(host, {
						active: false,
						item: {
							id: 'scope',
							line: '',
							overline: Option.none(),
							problem: Option.none(),
							summary: Option.none(),
							title: 'Scope',
							trailing: Option.none()
						},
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
					...(app.scheduled
						? []
						: [
								{label: 'Memory', line: Option.none(), value: app.memory},
								{label: 'CPU', line: Option.none(), value: app.cpu}
							]),
					...app.facts
				] satisfies readonly Fact[],
				(entry: Fact) =>
					ui.row(host, {
						active: false,
						item: {
							id: entry.label,
							line: Option.getOrElse(entry.line, Function.constant('')),
							overline: Option.none(),
							problem: Option.none(),
							summary: Option.none(),
							title: entry.label,
							trailing: Option.some(entry.value)
						}
					})
			),
			...Array.map(app.exposures, site =>
				ui.row(host, {
					active: false,
					item: {
						id: site.id,
						line: '',
						overline: Option.none(),
						problem: Option.none(),
						summary: Option.none(),
						title: 'Site',
						trailing: Option.none()
					},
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
