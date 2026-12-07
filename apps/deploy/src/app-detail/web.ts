import {Array, Filter, Function, Option, String, pipe} from 'effect'

import {FactStrip, ProcessTable} from '@deslop/components/web/tables'

import type {DeployScreen} from '#app'

import {cover, rowActions, webSection} from '#inventory/web.ts'
import type {SiteRow, WebHost, WebLeaf, WebUi} from '#inventory/web.ts'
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
			pill || (app.item.running && app.status === undefined) ? '' : app.state,
			Option.getOrElse(app.request, Function.constant(''))
		],
		Array.filter(String.isNonEmpty),
		Array.join(' · ')
	)

	return {
		badge: pill ? ui.status(host, {label: app.state, presentation: 'pill', tone: app.status ?? 'success'}) : undefined,
		leading: cover(host, ui, app.item, {size: 56}),
		subtitle: Option.getOrUndefined(Option.liftPredicate(subtitle, String.isNonEmpty)),
		title: app.name
	}
}

// An app's detail pane: its last hour, facts and sites, processes and jobs; a process picked in its tree is charted alone.
export function appRows(host: WebHost, screen: DeployScreen, app: NonNullable<DeployScreen['detail']>, ui: WebUi) {
	const processes = Array.map(app.processes, process => ({
		cpu: process.cpu,
		depth: process.depth,
		id: process.key,
		line: process.line,
		memory: process.memory,
		title: process.label,
		trend: ui.sparkline(host, {
			marks: process.trend,
			now: screen.now,
			readings: Option.getOrElse(process.readings, Array.empty)
		})
	}))
	const [primary, rest] = Array.partition(
		[
			...(app.scheduled
				? []
				: [
						{label: 'Memory', line: Option.none(), value: app.memory},
						{label: 'CPU', line: Option.none(), value: app.cpu}
					]),
			...app.facts
		] satisfies readonly Fact[],
		Filter.fromPredicate(fact => Array.contains(['Memory', 'CPU', 'Port'], fact.label))
	)
	const details = webSection(host, ui, 'details', 'Details', [
		...Array.map(rest, (entry: Fact) =>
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
	])
	return [
		...(app.charted
			? [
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
			: Array.empty<WebLeaf>()),
		...pipe(
			Option.fromUndefinedOr(screen.historyStatus),
			Option.filter(status => !status.retry),
			Option.map(status => ui.notice(host, status.text, Option.none())),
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
			app.charted
				? Array.empty<WebLeaf>()
				: Array.match(processes, {onEmpty: Array.empty<WebLeaf>, onNonEmpty: rows => [ProcessTable(host, rows)]})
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
					href: screen.href(job.id),
					item: job,
					select: screen.selection.select
				})
			)
		)
	]
}
