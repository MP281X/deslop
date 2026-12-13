import {Array, Function, Option} from 'effect'

import {READY} from '@deslop/components/panes'
import {kpiStrip} from '@deslop/components/web/hero'
import type {WebHost} from '@deslop/components/web/page'
import {headerActions, list, row, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'

import type {DeployScreen} from '#app'

import {tracesSite} from './screen.ts'

import {itemOwner} from '#inventory/shared.ts'
import {colorOf, machinePage, noticeSection, problemRow, withChart} from '#machine/web.ts'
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
		if (Option.isNone(screen.machine)) return {content: Function.constUndefined, read: screen.inventoryRead, title: ''}
		if (Option.isSome(screen.id) && screen.routeMissing) return unavailable('Not found')
		return unavailable('No apps')
	}
	const links = [
		...Option.toArray(
			Option.map(tracesSite(app, screen.range, screen.scopeOrigin), site => ({
				color: undefined,
				id: 'scope',
				line: undefined,
				name: 'Scope',
				url: site.url
			}))
		),
		...Array.flatMap(app.exposures, site => {
			const color = site.status === undefined ? undefined : colorOf(site.status)
			return site.url === undefined ? [] : [{color, id: site.id, line: site.line, name: site.label, url: site.url}]
		})
	]
	return {
		// A service's page: its CPU over its memory chart, active processes, links and facts.
		content: () =>
			withChart(
				h,
				screen,
				directory,
				`detail:${app.item.id}`,
				{id: Option.some(itemOwner(app.item)), label: `${app.name} memory`},
				chart =>
					list(h, {
						columns: true,
						key: app.item.id,
						rows: [
							!app.scheduled &&
								kpiStrip(h, 'kpis', [
									{label: 'CPU', value: app.cpu},
									{label: 'Inventory', value: screen.inventoryTime}
								]),
							app.charted && chart,
							app.charted && noticeSection(h, screen, 'history', screen.historyNotice),
							Option.isSome(app.hourProblem) &&
								section(h, 'hour', '', problemRow(h, screen, 'hour-problem', app.hourProblem)),
							(Array.isReadonlyArrayNonEmpty(app.processes) || Option.isSome(app.processProblem)) &&
								section(h, 'processes', app.processTitle, [
									...Array.map(app.processes, process =>
										row(h, {id: process.key, name: process.label, value: process.value, wrap: true})
									),
									problemRow(h, screen, 'processes-problem', app.processProblem)
								]),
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
											name: link.name,
											subtitle: link.line
										})
									)
								),
							(Array.isReadonlyArrayNonEmpty(app.facts) || Option.isSome(app.restartProblem)) &&
								section(h, 'facts', 'Details', [
									problemRow(h, screen, 'restarts-problem', app.restartProblem),
									...Array.map(app.facts, fact => row(h, {id: fact.id, name: fact.label, value: fact.value}))
								])
						]
					})
			),
		controls,
		read: READY,
		subtitle: Array.join(
			[...Option.toArray(Option.fromUndefinedOr(app.subtitle)), ...Option.toArray(screen.listStatus)],
			' · '
		),
		title: app.name
	} satisfies ColumnOptions<never>
}
