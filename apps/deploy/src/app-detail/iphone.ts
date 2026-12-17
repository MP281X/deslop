import {Array, Function, Option, Predicate} from 'effect'

import {NOT_FOUND} from '@deslop/components/format'
import {fact, linkRow, list, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {READY} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'

import type {DeployScreen} from '#app'

import {LIVE, processSection, tracesSite} from './screen.ts'

import {processRow, subtreeRows} from '#home/iphone.ts'
import {subtree} from '#home/screen.ts'
import {itemOwner} from '#inventory/shared.ts'
import {chartSection, machinePage, problemRow} from '#machine/iphone.ts'

function unavailableColumn(options: Parameters<typeof unavailable<never>>[1]) {
	return {content: () => unavailable<never>(system, options), read: READY, title: ''} satisfies ColumnOptions<never>
}

// The service's processes: its hour's forest when the hour holds one, else what the inventory last read.
function processRows(screen: DeployScreen, theme: Theme, app: NonNullable<DeployScreen['detail']>) {
	const hour = subtree(screen.processBoard, app.item, screen, {detail: true})
	const live = processSection(app, LIVE)
	const palette = iphonePalettes[theme.scheme]
	return [
		...(app.charted && Option.isSome(screen.machine) && hour.hasChildren
			? subtreeRows(screen, theme, hour)
			: Array.map(live.rows, process =>
					processRow(screen, theme, {
						depth: process.depth,
						key: process.key,
						name: process.name,
						stopped: process.stopped,
						title: process.label,
						toggle: Option.none(),
						usage: process.stopped ? '' : process.value
					})
				)),
		Option.getOrUndefined(
			Option.map(live.note, name => fact<never>(system, theme, {color: palette.ink2, id: 'processes-note', name}))
		),
		problemRow(theme, 'processes-problem', live.problem)
	]
}

// The detail beside or over the list: the machine or the service chosen, else the machine.
export function detail(screen: DeployScreen, theme: Theme) {
	const app = screen.detail
	if (screen.machineSelected) return machinePage(screen, theme)
	if (Predicate.isUndefined(app)) {
		if (Option.isNone(screen.machine)) return {content: Function.constUndefined, read: screen.inventoryRead, title: ''}
		// No exposure to open: the page itself says so.
		if (screen.exposuresPage && Option.isNone(screen.id)) {
			return {content: Function.constUndefined, read: READY, title: ''}
		}
		if (Option.isSome(screen.id) && screen.routeMissing) {
			return unavailableColumn({symbol: 'questionmark.folder', title: NOT_FOUND})
		}
		return unavailableColumn({symbol: 'tray', title: screen.emptyLabel})
	}
	const palette = iphonePalettes[theme.scheme]
	const links = [
		// Scope's own app opens the traces at the same place its site would.
		...Option.toArray(
			Option.map(tracesSite(app, screen.scopeOrigin), site => ({
				color: undefined,
				id: 'scope',
				line: undefined,
				name: 'Scope',
				url: `scope://${site.path}`
			}))
		),
		// A failing address says why under its host, in its state's ink.
		...Array.flatMap(app.exposures, site =>
			Option.toArray(
				Option.map(Option.fromUndefinedOr(site.url), url => ({
					color: Option.getOrUndefined(Option.map(Option.fromUndefinedOr(site.status), status => palette[status])),
					id: site.id,
					line: site.line,
					name: site.label,
					url
				}))
			)
		)
	]
	const processes = processRows(screen, theme, app)
	return {
		content: () =>
			list<never>(system, {
				key: app.item.id,
				rows: [
					(app.status.tone !== 'healthy' || Predicate.isNotUndefined(app.reason)) &&
						section<never>(
							system,
							'state',
							'',
							fact<never>(system, theme, {
								chip: {label: app.status.text, state: app.status.tone},
								id: 'status',
								name: app.reason ?? 'Status',
								wrap: true
							})
						),
					app.charted && chartSection(screen, theme, Option.some(itemOwner(app.item))),
					Option.isSome(app.hourProblem) &&
						section<never>(system, 'hour', '', problemRow(theme, 'hour-problem', app.hourProblem)),
					// Where the service is reached, its site and its traces, before what it runs, so they show without scrolling.
					Array.isReadonlyArrayNonEmpty(links) &&
						section<never>(
							system,
							'links',
							'',
							Array.map(links, link =>
								linkRow<never>(
									system,
									theme,
									{color: link.color, id: link.id, name: link.name, opens: 'outside', subtitle: link.line, wrap: true},
									el => screen.openUrl(el, 'buttonPress', link.url)
								)
							)
						),
					Array.some(processes, found => Predicate.isNotUndefined(found) && found !== false) &&
						section<never>(system, 'processes', 'Processes', processes),
					(Array.isReadonlyArrayNonEmpty(app.facts) || Option.isSome(app.restartProblem)) &&
						section<never>(system, 'facts', 'Details', [
							problemRow(theme, 'restarts-problem', app.restartProblem),
							...Array.map(app.facts, found =>
								fact<never>(system, theme, {id: found.id, name: found.label, value: found.value})
							)
						])
				]
			}),
		read: READY,
		title: app.name
	} satisfies ColumnOptions<never>
}
