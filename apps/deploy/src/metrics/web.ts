import {Array, Function, Number, Option, String, Struct, pipe} from 'effect'

import {noneFor, noneOf, percentOf, windowOf} from '@deslop/components/format'
import {Tile} from '@deslop/components/wall'
import {Answer, wrongFirst} from '@deslop/components/web/answer'
import type {WebHost} from '@deslop/components/web/page'
import {Graph} from '@deslop/components/web/row'
import {Mark} from '@deslop/components/web/status'
import {TONES, TileIcon, appIcon, standing} from '@deslop/components/web/wall'

import type {AppResourceUsage, ResourceSort, ResourceSummary} from './contract.ts'
import {bytesLabel} from './shared.ts'

// The chart of a tile that shows each measure.
const CHARTS = {cpu: 'CPU', memory: 'Memory'} as const satisfies Record<ResourceSort, string>

// An app of the machine now: its name in an answer, the words it is found by, and its tile over the window if it has one.
export type AppTile = {
	readonly id: AppResourceUsage['id']
	readonly name: string
	readonly tile: Option.Option<Tile>
	readonly words: readonly string[]
}

function measureEnd(sort: ResourceSort, app: AppResourceUsage) {
	return Option.getOrElse(
		sort === 'cpu' ? Option.map(app.cpu, percentOf) : Option.some(bytesLabel(app.mib * 1024 ** 2)),
		Function.constant('–')
	)
}

// What read_resource_history answered: the machine first, then each app, with the measure asked for over the window. What is wrong comes before the rest.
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
			end: measureEnd(answer.sort, app),
			name: app.name,
			tile: pipe(
				tiles.apps,
				Array.findFirst(known => known.id === app.id && Option.isSome(known.tile)),
				Option.flatMap(Struct.get('tile'))
			)
		})),
		...Array.map(idle, known => ({
			end: answer.sort === 'cpu' ? percentOf(0) : bytesLabel(0),
			name: known.name,
			tile: known.tile
		}))
	]
	const mean = answer.sort === 'cpu' ? answer.cpuPct.mean : answer.memoryPct.mean
	const rows = [
		...Array.map(Option.isNone(asked) ? Option.toArray(tiles.machine) : [], tile => ({
			end: Option.match(mean, {onNone: Function.constant('–'), onSome: percentOf}),
			name: tile.name,
			tile: Option.some(tile)
		})),
		...found
	]
	if (Array.isReadonlyArrayEmpty(rows)) {
		const title = Option.match(answer.app, {onNone: () => noneOf('apps'), onSome: word => noneFor('apps', word)})
		return Answer(h, {form: 'rows', items: [{key: 'none', lead: Mark(h, appIcon('deploy')), title}]})
	}
	const over = `${CHARTS[answer.sort]} over ${windowOf(answer.minutes)}`
	// Two apps can share a name.
	return Answer(h, {
		form: 'rows',
		items: wrongFirst(
			Array.map(rows, (row, at) => ({
				end: {text: row.end},
				graph: pipe(
					row.tile,
					Option.flatMap(Struct.get('timeline')),
					Option.flatMap(timeline => Array.findFirst(timeline.charts, chart => chart.label === CHARTS[answer.sort])),
					Option.map(chart =>
						Graph(
							h,
							Array.map(chart.steps, step => ({reach: Option.map(step, Number.multiply(0.01))}))
						)
					),
					Option.getOrUndefined
				),
				key: `${at}`,
				lead: Option.match(row.tile, {
					onNone: () => Mark(h, {symbol: 'server.rack'}),
					onSome: tile => TileIcon(h, Tile.face(tile))
				}),
				line: pipe(
					row.tile,
					Option.filter(tile => tile.health !== 'fine'),
					Option.map(tile => ({text: standing(tile), tone: TONES[tile.health]})),
					Option.getOrUndefined
				),
				// Said once, on the first.
				note: at === 0 ? over : undefined,
				title: Option.match(row.tile, {onNone: () => row.name, onSome: Struct.get('name')})
			}))
		)
	})
}
