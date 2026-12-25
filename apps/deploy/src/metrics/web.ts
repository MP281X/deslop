import {Array, Function, Number, Option, Predicate, String, Struct, pipe} from 'effect'

import {noneFor, percentOf, windowOf} from '@deslop/components/format'
import {Tile, Timeline, Wall} from '@deslop/components/wall'
import type {Chart} from '@deslop/components/wall'
import {AnswerCard, AnswerRows, Told} from '@deslop/components/web/answer'
import type {WebHost} from '@deslop/components/web/page'
import {Graph} from '@deslop/components/web/row'
import {Mark} from '@deslop/components/web/status'
import {LINE_MARKS, TONES, TileCardBody, TileIcon, appIcon, standing} from '@deslop/components/web/wall'

import {AppResourceUsage} from './contract.ts'
import type {ResourceSort, ResourceSummary} from './contract.ts'
import {bytesLabel} from './shared.ts'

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

// The worst app's name, and how many more are in trouble.
function namedOf(tile: Tile, more: number) {
	return more > 0 ? `${tile.name} +${more}` : tile.name
}

// How much of the machine was used over the window, on average.
function shareOf(answer: ResourceSummary) {
	const [mean, words] =
		answer.sort === 'cpu' ? ([answer.cpuPct.mean, 'CPU'] as const) : ([answer.memoryPct.mean, 'memory'] as const)
	return {figure: Option.match(mean, {onNone: Function.constant('–'), onSome: percentOf}), words}
}

// The machine over the window in the measure asked for alone; what is wrong with it stays its headline.
function machineOver(tile: Tile, answer: ResourceSummary) {
	return Tile.make(
		Struct.assign(tile, {
			...(tile.health === 'fine' ? shareOf(answer) : Struct.pick(tile, ['figure', 'words'])),
			timeline: Option.map(tile.timeline, timeline =>
				Timeline.make(Struct.assign(timeline, {charts: chartsOf(tile, answer.sort)}))
			)
		})
	)
}

// What read_resource_history answered: one grey line with the machine's share or what the app asked for used, and in colour what is wrong; a tap opens the chart and ranked list.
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
				line: Option.getOrUndefined(Option.map(troubled, tile => standing(tile))),
				lineTone: Option.getOrUndefined(Option.map(troubled, tile => TONES[tile.health])),
				title: rowTitle(row.app, row.tile)
			}
		})
	)
	const [first, ...others] = found
	const heaviest = Predicate.isUndefined(first)
		? undefined
		: `${rowTitle(first.app, first.tile)} ${measureEnd(answer.sort, first.app)}`
	// The app in the worst state, said on the line with how many more there are.
	const known = Array.getSomes(Array.map(found, Struct.get('tile')))
	const lead = Wall.lead(Wall.make({tiles: known}))
	const more = Number.decrement(Array.countBy(known, tile => tile.health !== 'fine'))
	const ill = Option.filter(tiles.machine, tile => tile.health !== 'fine')
	const over = windowOf(answer.minutes)
	const asks = Option.getOrUndefined(answer.app)
	if (Predicate.isUndefined(asks)) {
		const machine = Option.map(tiles.machine, tile => machineOver(tile, answer))
		const share = shareOf(answer)
		return AnswerCard(h, {
			body: [...Array.map(Option.toArray(machine), tile => TileCardBody(h, tile, {app: 'deploy', held: []})), rows],
			detail: Option.match(lead, {
				onNone: () => heaviest,
				onSome: tile =>
					Told(h, {text: `${namedOf(tile, more)} ${standing(tile)}`, tone: Option.fromUndefinedOr(TONES[tile.health])})
			}),
			headline: Option.match(ill, {
				onNone: () => `${share.figure} ${share.words} over ${over}`,
				onSome: tile => `${tile.name} ${standing(tile)}`
			}),
			marks: [Mark(h, appIcon('deploy'))],
			tone: Option.getOrUndefined(Option.map(ill, tile => TONES[tile.health]))
		})
	}
	if (Predicate.isUndefined(first) || Predicate.isUndefined(heaviest)) {
		return AnswerCard(h, {headline: noneFor('apps', asks), marks: [Mark(h, appIcon('deploy'))]})
	}
	const alone = Option.filter(first.tile, () => Array.isReadonlyArrayEmpty(others))
	return AnswerCard(h, {
		body: Option.match(alone, {onNone: () => rows, onSome: tile => TileCardBody(h, tile, {app: 'deploy', held: []})}),
		detail: Option.match(lead, {onNone: () => `${over} average`, onSome: standing}),
		headline: Option.match(lead, {onNone: () => heaviest, onSome: tile => namedOf(tile, more)}),
		marks: pipe(
			found,
			Array.take(LINE_MARKS),
			Array.map(row => rowMark(h, row.tile))
		),
		tone: Option.getOrUndefined(Option.map(lead, tile => TONES[tile.health]))
	})
}
