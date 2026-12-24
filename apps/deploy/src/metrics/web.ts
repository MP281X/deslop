import {Array, Function, Option, Predicate, String, Struct, pipe} from 'effect'
import type {Duration} from 'effect'

import {noneFor, percentOf, windowOf} from '@deslop/components/format'
import {Tile, Timeline} from '@deslop/components/wall'
import type {Chart} from '@deslop/components/wall'
import {AnswerLead, AnswerRows} from '@deslop/components/web/answer'
import {Empty} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Graph} from '@deslop/components/web/row'
import {Mark} from '@deslop/components/web/status'
import {TONES, TileIcon} from '@deslop/components/web/wall'

import {AppResourceUsage} from './contract.ts'
import type {ResourceSort} from './contract.ts'
import {bytesLabel} from './shared.ts'

import {appsView} from '#health/web.ts'

// The chart of a tile that shows each measure.
const CHARTS = {cpu: 'CPU', memory: 'Memory'} as const satisfies Record<ResourceSort, string>

// What read_resource_history answered, as far as its card reads it.
export type ResourceAnswer = {
	readonly app: Option.Option<string>
	readonly apps: readonly AppResourceUsage[]
	readonly cpuPct: {readonly mean: Option.Option<number>}
	readonly memoryPct: {readonly mean: Option.Option<number>}
	readonly minutes: Duration.Duration
	readonly sort: ResourceSort
}

// An app of the machine now: its name in an answer, the words it is found by, and its tile over the window if it has one.
export type AppTile = {readonly name: string; readonly tile: Option.Option<Tile>; readonly words: readonly string[]}

function chartsOf(tile: Tile, sort: ResourceSort) {
	return pipe(
		tile.timeline,
		Option.map(timeline => Array.filter(timeline.charts, chart => chart.label === CHARTS[sort])),
		Option.getOrElse(Array.empty<Chart>)
	)
}

// An app's average over the window in the measure asked for, its line beside it, and under its name what is wrong with it.
function rowOf(h: WebHost, sort: ResourceSort, app: AppResourceUsage, tile: Option.Option<Tile>) {
	const troubled = Option.filter(tile, found => found.health !== 'fine')
	return {
		end: Option.getOrElse(
			sort === 'cpu' ? Option.map(app.cpu, percentOf) : Option.some(bytesLabel(app.mib * 1024 ** 2)),
			Function.constant('–')
		),
		graph: pipe(
			tile,
			Option.flatMap(found => Array.head(chartsOf(found, sort))),
			Option.map(chart =>
				Graph(
					h,
					Array.map(chart.steps, step => ({reach: Option.map(step, share => share / 100)}))
				)
			),
			Option.getOrUndefined
		),
		lead: Option.match(tile, {onNone: () => Mark(h, {symbol: 'server.rack'}), onSome: found => TileIcon(h, found)}),
		line: Option.getOrUndefined(Option.map(troubled, found => `${found.figure} ${found.words}`)),
		lineTone: Option.getOrUndefined(Option.map(troubled, found => TONES[found.health])),
		title: Option.match(tile, {onNone: () => app.name, onSome: Struct.get('name')})
	}
}

// The machine over the window in the measure asked for alone; what is wrong with it stays its headline.
function machineOver(tile: Tile, answer: ResourceAnswer) {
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

// What read_resource_history answered: the one app asked for as the page opens it, or the apps found, the heaviest first, under the machine when no app was asked for.
export function resourcesAnswer(
	h: WebHost,
	answer: ResourceAnswer,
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
		Array.map(found, (row, at) => ({...rowOf(h, answer.sort, row.app, row.tile), key: `${at}`}))
	)
	return Option.match(answer.app, {
		onNone: () => [
			...Array.flatMap(Option.toArray(tiles.machine), tile => appsView(h, [machineOver(tile, answer)], {alone: true})),
			rows
		],
		onSome: name => {
			const [first, ...others] = found
			if (Predicate.isUndefined(first)) return Empty(h, {title: noneFor('apps', name)})
			return pipe(
				first.tile,
				Option.filter(() => Array.isReadonlyArrayEmpty(others)),
				Option.match({
					onNone: () => [
						AnswerLead(h, {
							named: true,
							note: {text: `${windowOf(answer.minutes)} average`, tone: Option.none()},
							value: {text: CHARTS[answer.sort], tone: Option.none()}
						}),
						rows
					],
					onSome: tile => appsView(h, [tile], {alone: true})
				})
			)
		}
	})
}
