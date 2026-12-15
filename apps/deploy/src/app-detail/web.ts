import {String, Array, Function, Option, Predicate} from 'effect'

import {PaneRead, READY} from '@deslop/components/panes'
import {kpiStrip} from '@deslop/components/web/hero'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {headerActions, list, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'

import type {DeployScreen} from '#app'

import {tracesSite} from './screen.ts'

import {itemOwner} from '#inventory/shared.ts'
import {machinePage, noticeSection, problemRow, toneOf, withChart} from '#machine/web.ts'
import type {Directory} from '#machine/web.ts'

// A detail with nothing to show: one centred line.
function unavailable(line: string) {
	return {
		content: Function.constUndefined,
		read: PaneRead.Failed({message: line, retry: false}),
		title: ''
	} satisfies ColumnOptions<never>
}

// The detail beside or over the list: the machine or the service chosen, else the first service. Its controls are what the service can do.
export function detail(h: WebHost, screen: DeployScreen, directory: Directory) {
	const controls = headerActions(h, {actions: screen.actions, choose: screen.choose})
	const app = screen.detail
	if (screen.machineSelected) {
		const machine = machinePage(h, screen, directory)
		return {...machine, controls: [machine.controls, controls]}
	}
	if (Predicate.isUndefined(app)) {
		if (Option.isNone(screen.machine)) return {content: Function.constUndefined, read: screen.inventoryRead, title: ''}
		if (Option.isSome(screen.id) && screen.routeMissing) return unavailable('Not found')
		return unavailable('No apps')
	}
	const links = [
		...Option.toArray(
			Option.map(tracesSite(app, screen.range, screen.scopeOrigin), site => ({
				id: 'scope',
				line: undefined,
				name: 'Scope',
				tone: undefined,
				url: site.url
			}))
		),
		...Array.flatMap(app.exposures, site => {
			const tone = Predicate.isUndefined(site.status) ? undefined : toneOf(site.status)
			return Predicate.isUndefined(site.url)
				? []
				: [{id: site.id, line: site.line, name: site.label, tone, url: site.url}]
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
										Row.Root(h, {key: process.key}).children(
											Row.Content(h).children(
												Row.Title(h, {text: process.label, wrap: true}),
												!String.isEmpty(process.value) && Row.Value(h, {text: process.value, wrap: true})
											)
										)
									),
									problemRow(h, screen, 'processes-problem', app.processProblem)
								]),
							Array.isReadonlyArrayNonEmpty(links) &&
								section(
									h,
									'links',
									'',
									Array.map(links, link =>
										Row.Root(h, {key: link.id}).children(
											Row.Content(h).children(
												Predicate.isUndefined(link.line) || String.isEmpty(link.line)
													? Row.Title(h, {text: link.name, tone: link.tone})
													: Row.Labels(h).children(
															Row.Title(h, {text: link.name, tone: link.tone}),
															Row.Line(h).children(link.line)
														)
											),
											// One Open that goes there, as a link out.
											Row.ActionLink(h, {href: link.url}).children('Open')
										)
									)
								),
							(Array.isReadonlyArrayNonEmpty(app.facts) || Option.isSome(app.restartProblem)) &&
								section(h, 'facts', 'Details', [
									problemRow(h, screen, 'restarts-problem', app.restartProblem),
									...Array.map(app.facts, fact =>
										Row.Root(h, {key: fact.id}).children(
											Row.Content(h).children(
												Row.Title(h, {text: fact.label}),
												!String.isEmpty(fact.value) && Row.Value(h, {text: fact.value})
											)
										)
									)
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
