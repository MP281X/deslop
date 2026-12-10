import {Array, Function, Option, String, pipe} from 'effect'

import type {SFSymbol} from '@deslop/components/model'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {heroMetrics} from '@deslop/components/native/hero'
import type {HeroMetricOptions} from '@deslop/components/native/hero'
import {list, row, rowAction, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {READY} from '@deslop/components/panes'
import {palettes} from '@deslop/components/styles'

import type {DeployScreen} from '#app'

import {tracesSite} from './screen.ts'

import {itemOwner} from '#inventory/shared.ts'
import {machinePage, withChart} from '#machine/iphone.ts'
import type {Directory} from '#machine/iphone.ts'
import {memoryBarsOf} from '#machine/screen.ts'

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
		if (screen.loading) return {content: Function.constUndefined, read: {...READY, loading: true}, title: ''}
		if (Option.isSome(screen.id) && screen.routeMissing) return unavailable('Not Found', 'questionmark.folder')
		return unavailable('No Apps', 'tray')
	}
	const processes = Array.dedupeWith(app.processes, (left, right) => left.track === right.track)
	const facts = app.facts
	const metrics: readonly HeroMetricOptions[] = [
		...(app.scheduled ? [] : [{label: 'CPU', value: app.cpu}]),
		...(Array.isReadonlyArrayNonEmpty(processes) ? [{label: 'PROCESSES', value: `${processes.length}`}] : []),
		...(Array.isReadonlyArrayNonEmpty(app.exposures) ? [{label: 'EXPOSURES', value: `${app.exposures.length}`}] : [])
	]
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
			withChart(
				h,
				directory,
				`detail:${app.item.id}`,
				board => (app.charted ? memoryBarsOf(board, directory.hue, Option.some(itemOwner(app.item))) : []),
				chart =>
					list<never>(system, {
						key: app.item.id,
						rows: [
							heroMetrics<never>(system, 'kpis', metrics),
							...(app.charted ? Option.toArray(chart) : []),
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
							Array.isReadonlyArrayNonEmpty(processes) &&
								section<never>(
									system,
									'processes',
									'Processes',
									Array.map(processes, process =>
										row<never>(system, {id: process.key, name: process.label, value: process.memory})
									)
								),
							Array.isReadonlyArrayNonEmpty(facts) &&
								section<never>(
									system,
									'facts',
									'Details',
									Array.map(facts, fact => row<never>(system, {id: fact.label, name: fact.label, value: fact.value}))
								)
						]
					})
			),
		read: {...READY, loading: app.charted && Option.isNone(directory.board) && screen.historyLoading},
		subtitle: pipe(
			[String.capitalize(app.state), app.subtitle ?? ''],
			Array.filter(String.isNonEmpty),
			Array.join(' · '),
			Option.liftPredicate(String.isNonEmpty),
			Option.getOrUndefined
		),
		title: app.name,
		toolbar
	} satisfies ColumnOptions<never>
}
