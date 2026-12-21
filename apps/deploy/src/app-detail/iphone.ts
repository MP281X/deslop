import {Array, pipe, Struct, Option, Predicate} from 'effect'

import {noneWithin} from '@deslop/components/format'
import {fact, linkRow, section} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {iphonePalettes} from '@deslop/components/tokens'

import type {DeployScreen} from '#app'

import {LIVE, processSection, tracesSite} from './screen.ts'

import {processRow, subtreeRows, resourceBands} from '#home/iphone.ts'
import {PROCESS_HOUR, subtree, capacityBands, hasReadings, restartTrack} from '#home/screen.ts'
import type {AppId} from '#inventory/contract.ts'
import {itemOwner} from '#inventory/shared.ts'
import {HISTORY_UNAVAILABLE, MACHINE} from '#machine/screen.ts'

export function problemRow(theme: Theme, id: string, problem: Option.Option<string>) {
	return Option.getOrUndefined(
		Option.map(problem, name => fact<never>(system, theme, {color: iphonePalettes[theme.scheme].warning, id, name}))
	)
}

// The span's CPU and RAM, Disk for the machine and a service's restarts, as the first card of a detail. It holds its height from the first read on: empty, redacted tracks until the span lands, a line only when the history failed.
export function chartSection(screen: DeployScreen, theme: Theme, id: Option.Option<AppId>) {
	const machine = Option.getOrUndefined(screen.machine)
	if (Predicate.isUndefined(machine)) return undefined
	const key = `chart:${Option.getOrElse(id, () => MACHINE)}`
	// A service's restarts plot under its CPU and RAM, even through a span with no readings, as a crash loop's can be.
	const restarts = pipe(
		id,
		Option.flatMap(() => Option.fromUndefinedOr(screen.detail)),
		Option.flatMap(Struct.get('restarts'))
	)
	// Restarts are read apart from the history, so a history that failed still says how often the service restarted.
	if (screen.history === 'failed') {
		return section<never>(system, key, '', [
			problemRow(theme, 'history', Option.some(HISTORY_UNAVAILABLE)),
			Option.getOrUndefined(
				Option.map(restarts, found => {
					const track = restartTrack(screen.processBoard, found)
					return fact<never>(system, theme, {
						id: 'restarts',
						name: track.label,
						value: track.note,
						valueColor: Predicate.isUndefined(track.tone) ? undefined : iphonePalettes[theme.scheme][track.tone]
					})
				})
			)
		])
	}
	// A read span with nothing in it says so, where a pending one holds the tracks' place.
	if (
		screen.history === 'read' &&
		!hasReadings(capacityBands(screen.processBoard, machine, id)) &&
		!Option.exists(restarts, found => found.pending || Array.isReadonlyArrayNonEmpty(found.at))
	) {
		return section<never>(
			system,
			key,
			'',
			fact<never>(system, theme, {
				color: iphonePalettes[theme.scheme].ink2,
				id: 'no-readings',
				name: noneWithin('readings', screen.processBoard.range)
			})
		)
	}
	return section<never>(
		system,
		key,
		'',
		resourceBands(theme, machine, screen.processBoard, id, {pending: screen.history === 'pending', restarts})
	)
}

// The service's processes: its hour's forest when the hour holds one, titled for its hour whatever the range, else what the inventory last read.
function processRows(screen: DeployScreen, theme: Theme, app: NonNullable<DeployScreen['detail']>) {
	const hour = subtree(screen.processBoard, app.item, screen, {detail: true})
	const live = processSection(app, LIVE)
	const charted = app.charted && Option.isSome(screen.machine) && hour.hasChildren
	return {
		rows: [
			...(charted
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
			problemRow(theme, 'processes-problem', live.problem)
		],
		title: charted ? PROCESS_HOUR : 'Processes'
	}
}

export function detail(screen: DeployScreen, theme: Theme, app: NonNullable<DeployScreen['detail']>) {
	const palette = iphonePalettes[theme.scheme]
	const links = [
		// Scope's own app opens the traces at the same place its site would.
		...Option.toArray(
			Option.map(tracesSite(app, screen.scopeOrigin, screen.range), site => ({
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
	return [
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
		Array.some(processes.rows, found => Predicate.isNotUndefined(found) && found !== false) &&
			section<never>(system, 'processes', processes.title, processes.rows),
		(Array.isReadonlyArrayNonEmpty(app.facts) || Option.isSome(app.restartProblem)) &&
			section<never>(system, 'facts', 'Details', [
				problemRow(theme, 'restarts-problem', app.restartProblem),
				...Array.map(app.facts, found =>
					fact<never>(system, theme, {id: found.id, name: found.label, value: found.value})
				)
			])
	]
}
