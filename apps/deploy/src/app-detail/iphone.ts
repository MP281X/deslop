import {Array, Function, Option} from 'effect'

import type {SFSymbol} from '@deslop/components/model'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {heroMetrics} from '@deslop/components/native/hero'
import {list, row, rowAction, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {READY} from '@deslop/components/panes'
import {palettes} from '@deslop/components/styles'

import type {DeployScreen} from '#app'

import {tracesSite} from './screen.ts'

import {itemOwner} from '#inventory/shared.ts'
import {machinePage, noticeSection, problemRow, withChart} from '#machine/iphone.ts'
import type {Directory} from '#machine/iphone.ts'
import {historyRead} from '#machine/screen.ts'

function unavailable(title: string, symbol: SFSymbol) {
	return {
		content: () => system.Unavailable<never>().prop('title', title).prop('systemImage', symbol),
		read: READY,
		title: ''
	} satisfies ColumnOptions<never>
}

// The detail beside or over the list: the machine or the service chosen, else the first service. Its toolbar is what the service can do.
export function detail(h: PhoneHost, screen: DeployScreen, directory: Directory) {
	const toolbar = {actions: screen.actions, choose: screen.choose}
	const hue = palettes[directory.scheme].accent.deploy
	const app = screen.detail
	if (screen.machineSelected) return {...machinePage(h, screen, directory), toolbar}
	if (app === undefined) {
		if (Option.isNone(screen.machine)) return {content: Function.constUndefined, read: screen.inventoryRead, title: ''}
		if (Option.isSome(screen.id) && screen.routeMissing) return unavailable('Not Found', 'questionmark.folder')
		return unavailable('No Apps', 'tray')
	}
	const links = [
		...Option.toArray(
			Option.map(tracesSite(app, screen.range, screen.scopeOrigin), site => ({
				color: undefined,
				id: 'scope',
				name: 'Scope',
				url: `scope://${site.path}`
			}))
		),
		...Array.flatMap(app.exposures, site => {
			const color = site.status === undefined ? undefined : palettes[directory.scheme][site.status]
			return site.url === undefined ? [] : [{color, id: site.id, name: site.label, url: site.url}]
		})
	]
	return {
		// A service's page under its chart: the processes it runs by memory, then its facts and where to open it.
		content: () =>
			withChart(h, directory, `detail:${app.item.id}`, Option.some(itemOwner(app.item)), chart =>
				list<never>(system, {
					key: app.item.id,
					rows: [
						!app.scheduled && heroMetrics<never>(system, 'kpis', [{label: 'CPU', value: app.cpu}]),
						...(app.charted ? Option.toArray(chart) : []),
						app.charted && Option.isSome(chart) && noticeSection(screen, directory, 'history', screen.historyNotice),
						Array.isReadonlyArrayNonEmpty(links) &&
							section<never>(
								system,
								'links',
								'',
								Array.map(links, link =>
									row<never>(system, {
										action: rowAction<never>(system, {disabled: false, hue, label: 'Open'}, el =>
											screen.openUrl(el, 'buttonPress', link.url)
										),
										color: link.color,
										id: link.id,
										name: link.name
									})
								)
							),
						(Array.isReadonlyArrayNonEmpty(app.processes) || Option.isSome(app.processProblem)) &&
							section<never>(system, 'processes', 'Processes', [
								...Array.map(app.processes, process =>
									row<never>(system, {id: process.key, name: process.label, value: process.memory})
								),
								problemRow(screen, directory, 'processes-problem', app.processProblem)
							]),
						(Array.isReadonlyArrayNonEmpty(app.facts) || Option.isSome(app.restartProblem)) &&
							section<never>(system, 'facts', 'Details', [
								problemRow(screen, directory, 'restarts-problem', app.restartProblem),
								...Array.map(app.facts, fact =>
									row<never>(system, {id: fact.label, name: fact.label, value: fact.value})
								)
							])
					]
				})
			),
		read: app.charted ? historyRead(screen, directory.board) : READY,
		subtitle: app.subtitle,
		title: app.name,
		toolbar
	} satisfies ColumnOptions<never>
}
