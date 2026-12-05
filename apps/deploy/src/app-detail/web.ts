import {Array, Boolean, Filter, Function, Option, String, pipe} from 'effect'

import {FactStrip, ProcessTable} from '@deslop/components/web/components'

import type {DeployScreen} from '#app'

import {cover, rowActions, webSection} from '#inventory/web.ts'
import type {SiteRow, WebHost, WebLeaf, WebUi} from '#inventory/web.ts'
import {load} from '#machine/screen.ts'
import type {Fact} from '#machine/screen.ts'

// A site as a link out, with its state beside it.
export function Site(h: WebHost, site: SiteRow) {
	return h.div
		.key(site.id)
		.children(
			Option.match(Option.fromUndefinedOr(site.url), {
				onNone: () => h.span.children(site.label),
				onSome: url =>
					h.a
						.class('design-site-link')
						.attrs({href: url, rel: 'noreferrer', target: '_blank', title: url})
						.children(site.label)
			}),
			site.status !== undefined && h.span.class(`design-site-${site.status}`).children(` · ${site.line ?? ''}`)
		)
}

// An app's name with what it is doing: a pill for its state when the app has one, else the state in words.
export function appHeading(host: WebHost, ui: WebUi, app: NonNullable<DeployScreen['detail']>) {
	const pill = app.status !== undefined && !app.scheduled && String.isNonEmpty(app.state)
	const subtitle = pipe(
		[
			app.subtitle,
			Boolean.match(pill || (app.item.running && app.status === undefined), {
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

// An app's detail pane: its last hour, facts and sites, processes and jobs.
export function appRows(host: WebHost, screen: DeployScreen, app: NonNullable<DeployScreen['detail']>, ui: WebUi) {
	const now = screen.now
	const processes = Array.map(app.processes, process => ({
		cpu: process.cpu,
		depth: process.depth,
		id: process.key,
		line: process.line,
		memory: process.memory,
		title: process.label,
		trend: ui.sparkline(host, {marks: process.trend, now, readings: process.readings ?? []})
	}))
	const [primary, rest] = Array.partition(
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
		Filter.fromPredicate(fact => Array.contains(['Memory', 'CPU', 'Port'], fact.label))
	)
	const details = webSection(host, ui, 'details', 'Details', [
		...Array.map(rest, (entry: Fact) =>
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
	])
	return [
		...Boolean.match(app.charted, {
			onFalse: Array.empty<WebLeaf>,
			onTrue: () => [
				ui.processHistory(host, {
					app: app.item.id,
					...(app.processHistory !== undefined && {history: app.processHistory}),
					...(screen.machine?.history !== undefined && {machine: screen.machine.history}),
					name: screen.machine?.name ?? 'Machine',
					now,
					range: screen.range,
					rows: Array.dedupeWith(app.processes, (left, right) => left.track === right.track)
				})
			]
		}),
		...pipe(
			Option.fromUndefinedOr(screen.historyStatus),
			Option.filter(status => !status.retry),
			Option.map(status => ui.notice(host, status.text)),
			Option.toArray
		),
		FactStrip(
			host,
			primary,
			pipe(
				screen.actions,
				Array.flatMap(action => action.menu ?? []),
				Array.filter(item => String.startsWith(item.label, 'Reach: ')),
				Array.map(item => ({...item, label: String.slice(item.label, 'Reach: '.length)}))
			),
			screen.choose
		),
		...webSection(
			host,
			ui,
			'processes',
			'Processes · Last hour',
			Boolean.match(app.charted, {
				onFalse: () =>
					Array.match(processes, {onEmpty: Array.empty<WebLeaf>, onNonEmpty: rows => [ProcessTable(host, rows)]}),
				onTrue: Array.empty<WebLeaf>
			})
		),
		...details,
		...webSection(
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
