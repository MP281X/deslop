import {Array, Function, Number, Option, Predicate, String, Struct, pipe} from 'effect'

import {noneFor, percentOf, windowOf} from '@deslop/components/format'
import {Tile, Timeline} from '@deslop/components/wall'
import type {Chart} from '@deslop/components/wall'
import {AnswerCard, AnswerRows} from '@deslop/components/web/answer'
import type {WebHost} from '@deslop/components/web/page'
import {Graph} from '@deslop/components/web/row'
import {Mark} from '@deslop/components/web/status'
import {TONES, TileCardBody, TileIcon, appIcon} from '@deslop/components/web/wall'

import {AppResourceUsage} from './contract.ts'
import type {ResourceSort, ResourceSummary} from './contract.ts'
import {bytesLabel} from './shared.ts'

import {appsView} from '#health/web.ts'

// The chart of a tile that shows each measure.
const CHARTS = {cpu: 'CPU', memory: 'Memory'} as const satisfies Record<ResourceSort, string>

// An app of the machine now: its name in an answer, the words it is found by, and its tile over the window if it has one.
export type AppTile = {readonly name: string; readonly tile: Option.Option<Tile>; readonly words: readonly string[]}

function chartsOf(tile: Tile, sort: ResourceSort) {
	return pipe(
		tile.timeline,
		Option.map(timeline => Array.filter(timeline.charts, chart => chart.label === CHARTS[sort])),
		Option.getOrElse(Array.empty<Chart>)
	)
}

function measureEnd(sort: ResourceSort, app: AppResourceUsage) {
	return Option.getOrElse(
		sort === 'cpu' ? Option.map(app.cpu, percentOf) : Option.some(bytesLabel(app.mib * 1024 ** 2)),
		Function.constant('–')
	)
}

function rowMark(h: WebHost, tile: Option.Option<Tile>) {
	return Option.match(tile, {
		onNone: () => Mark(h, {symbol: 'server.rack'}),
		onSome: found => TileIcon(h, Tile.face(found))
	})
}

function rowTitle(app: AppResourceUsage, tile: Option.Option<Tile>) {
	return Option.match(tile, {onNone: () => app.name, onSome: Struct.get('name')})
}

// The machine over the window in the measure asked for alone; what is wrong with it stays its headline.
function machineOver(tile: Tile, answer: ResourceSummary) {
	const [mean, words] =
		answer.sort === 'cpu' ? ([answer.cpuPct.mean, 'CPU'] as const) : ([answer.memoryPct.mean, 'memory'] as const)
	return Tile.make(
		Struct.assign(tile, {
			...(tile.health === 'fine'
				? {figure: Option.match(mean, {onNone: Function.constant('–'), onSome: percentOf}), words}
				: Struct.pick(tile, ['figure', 'words'])),
			timeline: Option.map(tile.timeline, timeline =>
				Timeline.make(Struct.assign(timeline, {charts: chartsOf(tile, answer.sort)}))
			)
		})
	)
}

// What read_resource_history answered: one grey line with the machine's share and heaviest app (or the one app asked for); a tap opens the chart and ranked list.
export function resourcesAnswer(
	h: WebHost,
	answer: ResourceSummary,
	tiles: {readonly apps: readonly AppTile[]; readonly machine: Option.Option<Tile>}
) {
	const asked = Option.map(answer.app, String.toLowerCase)
	// One down for the whole window used nothing, so no answer holds it.
	const idle = Array.filter(
		tiles.apps,
		app =>
			Array.isReadonlyArrayEmpty(answer.apps) &&
			Option.isSome(app.tile) &&
			Option.exists(asked, word => Array.some(app.words, String.includes(word)))
	)
	const found = [
		...Array.map(answer.apps, app => ({
			app,
			tile: pipe(
				tiles.apps,
				Array.findFirst(known => known.name === app.name && Option.isSome(known.tile)),
				Option.flatMap(Struct.get('tile'))
			)
		})),
		...Array.map(idle, known => ({
			app: AppResourceUsage.make({cpu: Option.some(0), cpuMax: Option.none(), mib: 0, mibMax: 0, name: known.name}),
			tile: known.tile
		}))
	]
	// Two apps can share a name.
	const rows = AnswerRows(
		h,
		Array.map(found, (row, at) => {
			const troubled = Option.filter(row.tile, tile => tile.health !== 'fine')
			return {
				end: measureEnd(answer.sort, row.app),
				graph: pipe(
					row.tile,
					Option.flatMap(tile => Array.head(chartsOf(tile, answer.sort))),
					Option.map(chart =>
						Graph(
							h,
							Array.map(chart.steps, step => ({reach: Option.map(step, Number.multiply(0.01))}))
						)
					),
					Option.getOrUndefined
				),
				key: `${at}`,
				lead: rowMark(h, row.tile),
				line: Option.getOrUndefined(Option.map(troubled, tile => `${tile.figure} ${tile.words}`)),
				lineTone: Option.getOrUndefined(Option.map(troubled, tile => TONES[tile.health])),
				title: rowTitle(row.app, row.tile)
			}
		})
	)
	const heaviest = Option.map(
		Array.head(found),
		top => `${rowTitle(top.app, top.tile)} ${measureEnd(answer.sort, top.app)}`
	)
	return Option.match(answer.app, {
		onNone: () => {
			const machine = Option.map(tiles.machine, tile => machineOver(tile, answer))
			const troubled = Option.filter(machine, tile => tile.health !== 'fine')
			const [mean, words] =
				answer.sort === 'cpu' ? ([answer.cpuPct.mean, 'CPU'] as const) : ([answer.memoryPct.mean, 'memory'] as const)
			const headline = Option.match(troubled, {
				onNone: () => `${Option.match(mean, {onNone: Function.constant('–'), onSome: percentOf})} ${words}`,
				onSome: tile => `${tile.name} ${tile.figure} ${tile.words}`
			})
			const detail = pipe(
				troubled,
				Option.flatMap(Struct.get('cause')),
				Option.orElse(() => heaviest),
				Option.getOrUndefined
			)
			const body = [
				...pipe(
					machine,
					Option.flatMap(tile => Option.fromUndefinedOr(TileCardBody(h, tile, {app: 'deploy', header: true}))),
					Option.toArray
				),
				rows
			]
			return AnswerCard(h, {
				body,
				detail,
				headline,
				marks: [Mark(h, appIcon('deploy'))],
				tone: Option.getOrUndefined(Option.map(troubled, tile => TONES[tile.health]))
			})
		},
		onSome: name => {
			const [first, ...others] = found
			if (Predicate.isUndefined(first)) {
				return AnswerCard(h, {headline: noneFor('apps', name), marks: [Mark(h, appIcon('deploy'))]})
			}
			return pipe(
				first.tile,
				Option.filter(() => Array.isReadonlyArrayEmpty(others)),
				Option.match({
					onNone: () => {
						const troubledTile = pipe(
							found,
							Array.findFirst(row => Option.exists(row.tile, tile => tile.health !== 'fine')),
							Option.flatMap(Struct.get('tile'))
						)
						return AnswerCard(h, {
							body: rows,
							detail: Option.match(troubledTile, {
								onNone: () => `${windowOf(answer.minutes)} average`,
								onSome: tile => `${tile.figure} ${tile.words}`
							}),
							headline: Option.match(troubledTile, {
								onNone: () => Option.getOrElse(heaviest, () => CHARTS[answer.sort]),
								onSome: Struct.get('name')
							}),
							marks: pipe(
								found,
								Array.take(6),
								Array.map(row => rowMark(h, row.tile))
							),
							tone: Option.getOrUndefined(Option.map(troubledTile, tile => TONES[tile.health]))
						})
					},
					onSome: tile => appsView(h, [tile], {alone: true})
				})
			)
		}
	})
}
