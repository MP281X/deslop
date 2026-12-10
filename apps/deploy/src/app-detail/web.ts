import {Array, Function, Option, String, pipe} from 'effect'

import {READY} from '@deslop/components/panes'
import {kpiStrip} from '@deslop/components/web/hero'
import type {KpiItemOptions} from '@deslop/components/web/hero'
import type {WebHost} from '@deslop/components/web/page'
import {headerActions, list, row, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'

import type {DeployScreen} from '#app'

import {tracesSite} from './screen.ts'

import {itemOwner} from '#inventory/shared.ts'
import {memoryBarsOf} from '#machine/screen.ts'
import {HUE, colorOf, machinePage, withChart} from '#machine/web.ts'
import type {Directory} from '#machine/web.ts'

// A detail with nothing to show: one centred line.
function unavailable(line: string) {
	return {
		content: Function.constUndefined,
		read: {...READY, problem: Option.some(line)},
		title: ''
	} satisfies ColumnOptions<never>
}

// The detail beside or over the list: the machine or the service chosen, else the first service. Its controls are what the service can do.
export function detail(h: WebHost, screen: DeployScreen, directory: Directory) {
	const controls = headerActions(h, {actions: screen.actions, choose: screen.choose})
	const app = screen.detail
	if (screen.machineSelected) return {...machinePage(h, screen, directory), controls}
	if (app === undefined) {
		if (screen.loading) return {content: Function.constUndefined, read: {...READY, loading: true}, title: ''}
		if (Option.isSome(screen.id) && screen.routeMissing) return unavailable('Not found')
		return unavailable('No apps')
	}
	const processes = Array.dedupeWith(app.processes, (left, right) => left.track === right.track)
	const facts = app.facts
	const metrics: readonly KpiItemOptions[] = [
		...(app.scheduled ? [] : [{label: 'CPU', value: app.cpu}]),
		...(Array.isReadonlyArrayNonEmpty(processes) ? [{label: 'Processes', value: `${processes.length}`}] : []),
		...(Array.isReadonlyArrayNonEmpty(app.exposures) ? [{label: 'Exposures', value: `${app.exposures.length}`}] : [])
	]
	const links = [
		...Option.toArray(
			Option.map(tracesSite(app, screen.range, screen.scopeOrigin), site => ({
				color: undefined,
				id: 'scope',
				name: 'Scope',
				url: site.url
			}))
		),
		...Array.flatMap(app.exposures, site => {
			const color = site.status === undefined ? undefined : colorOf(site.status)
			return site.url === undefined ? [] : [{color, id: site.id, name: site.label, url: site.url}]
		})
	]
	return {
		// A service's page under its chart: the processes it runs by memory, then its facts and where to open it.
		content: () =>
			withChart(
				h,
				screen,
				directory,
				`detail:${app.item.id}`,
				{
					label: `${app.name} memory`,
					up: board => (app.charted ? memoryBarsOf(board, HUE, Option.some(itemOwner(app.item))) : [])
				},
				chart =>
					list(h, {
						columns: true,
						key: app.item.id,
						rows: [
							kpiStrip(h, 'kpis', metrics),
							...(app.charted ? Option.toArray(chart) : []),
							Array.isReadonlyArrayNonEmpty(links) &&
								section(
									h,
									'links',
									'',
									Array.map(links, link =>
										row(h, {
											// One Open that goes there, as a link out.
											action: h.a
												.class('split-button')
												.attrs({href: link.url, rel: 'noreferrer', target: '_blank'})
												.children('Open'),
											color: link.color,
											id: link.id,
											name: link.name
										})
									)
								),
							Array.isReadonlyArrayNonEmpty(processes) &&
								section(
									h,
									'processes',
									'Processes',
									Array.map(processes, process => row(h, {id: process.key, name: process.label, value: process.memory}))
								),
							Array.isReadonlyArrayNonEmpty(facts) &&
								section(
									h,
									'facts',
									'Details',
									Array.map(facts, fact => row(h, {id: fact.label, name: fact.label, value: fact.value}))
								)
						]
					})
			),
		controls,
		read: {...READY, loading: app.charted && Option.isNone(directory.board) && screen.historyLoading},
		subtitle: pipe(
			[String.capitalize(app.state), app.subtitle ?? ''],
			Array.filter(String.isNonEmpty),
			Array.join(' · '),
			Option.liftPredicate(String.isNonEmpty),
			Option.getOrUndefined
		),
		title: app.name
	} satisfies ColumnOptions<never>
}
