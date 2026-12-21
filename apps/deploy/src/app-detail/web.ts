import type {DateTime} from 'effect'
import {String, Array, Option, Predicate} from 'effect'

import {SLOTS} from '@deslop/components/board'
import {STATUS, noneWithin, READING} from '@deslop/components/format'
import {Icon} from '@deslop/components/web'
import {Tree, TreeRow, Moments, Tracks} from '@deslop/components/web/chart'
import {BlockLabel, Block, Facts} from '@deslop/components/web/detail'
import {Notice} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Cell, Meta, RowExternal, Table, TableRow, Text} from '@deslop/components/web/table'

import type {DeployScreen} from '#app'

import {LIVE, processSection, tracesSite} from './screen.ts'

import {capacityAxis, capacityBands, hasReadings, restartTrack, trackOf} from '#home/screen.ts'
import {processTree, trackSpark} from '#home/view.ts'
import type {AppId} from '#inventory/contract.ts'
import {itemOwner} from '#inventory/shared.ts'
import {processCover} from '#inventory/web.ts'
import type {Board} from '#machine/screen.ts'
import {HISTORY_UNAVAILABLE} from '#machine/screen.ts'

const LINK = {label: 'Link', width: 'minmax(0, 1fr)'}
export type Machine = Option.Option.Value<DeployScreen['machine']>

// Colour is for state only: a quiet row has none.
export function toneOf(health: string) {
	if (health === 'error') return 'error' as const
	if (health === 'warning') return 'warning' as const
	return undefined
}

export function problemRow(h: WebHost, id: string, problem: Option.Option<string>) {
	return Option.getOrUndefined(Option.map(problem, text => Notice(h, {text, tone: 'warning'}).key(id)))
}

// The machine's or one service's span in one block: CPU and RAM, Disk for the machine and a service's restarts, stacked on one time axis, so a spike reads straight down to the restart under it.
export function resourceBands(
	h: WebHost,
	board: Board,
	machine: Machine,
	id: Option.Option<AppId>,
	restarts: Option.Option<{readonly at: readonly DateTime.Utc[]; readonly pending: boolean}> = Option.none()
) {
	const bands = capacityBands(board, machine, id)
	// While the range is on its way the tracks stand in their place, so the readings land without moving what is under them.
	if (
		!hasReadings(bands) &&
		!board.pending &&
		!Option.exists(restarts, found => found.pending || Array.isReadonlyArrayNonEmpty(found.at))
	) {
		return [Notice(h, {text: noneWithin('readings', board.range)}).key('usage')]
	}
	const label = `${Option.isSome(id) ? 'Usage' : 'Machine'} · ${board.range}`
	return [
		Block(h, {key: 'usage', label}).children(
			Tracks(h, {
				axis: capacityAxis(board),
				key: 'tracks',
				label,
				tracks: [
					...Array.map(bands, band => {
						const track = trackOf(band, {note: 'reading', service: Option.isSome(id)})
						return {
							chart: trackSpark(h, track, {pending: board.pending}),
							key: band.metric,
							label: track.label,
							note: board.pending ? READING : track.note,
							tone: track.tone
						}
					}),
					...Option.toArray(
						Option.map(restarts, found => {
							const track = restartTrack(board, found)
							return {
								chart: Moments(h, {
									at: track.at,
									from: track.from,
									label: track.summary,
									slots: SLOTS,
									to: track.to,
									tone: track.tone
								}),
								key: 'restarts',
								label: track.label,
								note: track.note,
								tone: track.tone
							}
						})
					)
				]
			})
		)
	]
}

// The span's CPU, RAM and restarts on fixed 0–100% of real machine capacity, or why there are none.
export function usageBlocks(h: WebHost, screen: DeployScreen, app: NonNullable<DeployScreen['detail']>) {
	const board = Option.getOrUndefined(screen.board)
	const machine = Option.getOrUndefined(screen.machine)
	if (!app.charted) return []
	if (Predicate.isNotUndefined(machine) && (Predicate.isNotUndefined(board) || screen.history === 'pending')) {
		return resourceBands(h, board ?? screen.processBoard, machine, Option.some(itemOwner(app.item)), app.restarts)
	}
	// Restarts are read apart from the history, so a history that failed still says how often the service restarted.
	return [
		Notice(h, {text: screen.history === 'pending' ? READING : HISTORY_UNAVAILABLE}).key('usage'),
		...Option.toArray(
			Option.map(app.restarts, found => {
				const track = restartTrack(screen.processBoard, found)
				return Facts(h, 'restarts', [{key: 'restarts', label: track.label, value: track.note}])
			})
		)
	]
}

export function detail(h: WebHost, screen: DeployScreen, app: NonNullable<DeployScreen['detail']>) {
	const links = [
		...Option.toArray(
			Option.map(tracesSite(app, screen.scopeOrigin, screen.range), site => ({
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
	const processes = processSection(app, LIVE)
	const tree = processTree(h, screen)
	return [
		Predicate.isNotUndefined(app.reason) &&
			Notice(h, {text: app.reason, tone: app.status.tone === 'error' ? 'error' : 'warning'}).key('problem'),
		...usageBlocks(h, screen, app),
		problemRow(h, 'hour-problem', app.hourProblem),
		(Predicate.isNotUndefined(tree) ||
			Array.isReadonlyArrayNonEmpty(processes.rows) ||
			Option.isSome(processes.note) ||
			Option.isSome(processes.problem)) &&
			Block(h, {flush: Predicate.isNotUndefined(tree), key: 'processes', label: 'Processes'}).children(
				BlockLabel(h, {count: processes.rows.length, label: 'Processes'}),
				tree ??
					Tree(h, 'Processes').children(
						Array.map(processes.rows, process =>
							TreeRow(h, {
								depth: process.depth,
								key: process.key,
								lead: processCover(h, process.name, process.label),
								meta: process.stopped ? STATUS.stopped : undefined,
								name: process.label
							})
						)
					),
				Option.getOrUndefined(Option.map(processes.note, text => Meta(h, text))),
				problemRow(h, 'processes-problem', processes.problem)
			),
		Array.isReadonlyArrayNonEmpty(links) &&
			Block(h, {flush: true, key: 'links', label: 'Links'}).children(
				BlockLabel(h, {label: 'Links'}),
				// Each row is its link out, marked as leaving the app.
				Table(h, {
					columns: [LINK],
					headless: true,
					key: 'links',
					label: 'Links',
					rows: Array.map(links, link =>
						TableRow(h, {key: link.id}).children(
							Cell(h, LINK, {name: true}).children(
								RowExternal(h, {href: link.url}).children(Text(h, {text: link.name, tone: link.tone})),
								Predicate.isNotUndefined(link.line) && !String.isEmpty(link.line) && Meta(h, link.line),
								Icon(h, 'arrow.up.right', 14)
							)
						)
					)
				})
			),
		(Array.isReadonlyArrayNonEmpty(app.facts) || Option.isSome(app.restartProblem)) &&
			Block(h, {key: 'facts', label: 'Details'}).children(
				problemRow(h, 'restarts-problem', app.restartProblem),
				Facts(
					h,
					'facts',
					Array.map(app.facts, fact => ({key: fact.id, label: fact.label, value: fact.value}))
				)
			)
	]
}
