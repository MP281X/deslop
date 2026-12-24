import {Array, Function, Option, Predicate, Record, String, Struct, pipe} from 'effect'

import {noneFor, percentOf} from '@deslop/components/format'
import type {Tile} from '@deslop/components/wall'
import {AnswerRows} from '@deslop/components/web/answer'
import {Empty} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Graph} from '@deslop/components/web/row'
import {Mark} from '@deslop/components/web/status'
import {TileIcon} from '@deslop/components/web/wall'

import type {AppResourceUsage, ResourceSort} from './contract.ts'
import {bytesLabel} from './shared.ts'

import {appsView} from '#health/web.ts'

// The chart of a tile that shows each measure.
const CHARTS = {cpu: 'CPU', memory: 'Memory'} as const satisfies Record<ResourceSort, string>

// What read_resource_history answered, as far as its card reads it.
export type ResourceAnswer = {
	readonly app: Option.Option<string>
	readonly apps: readonly AppResourceUsage[]
	readonly sort: ResourceSort
}

// An app's average over the window in the measure asked for, its line beside it.
function rowOf(h: WebHost, sort: ResourceSort, app: AppResourceUsage, tile: Option.Option<Tile>) {
	const steps = pipe(
		tile,
		Option.flatMap(Struct.get('timeline')),
		Option.flatMap(timeline => Array.findFirst(timeline.charts, chart => chart.label === CHARTS[sort])),
		Option.map(chart => Array.map(chart.steps, step => ({reach: Option.map(step, share => share / 100)})))
	)
	return {
		end: Option.getOrElse(
			sort === 'cpu' ? Option.map(app.cpu, percentOf) : Option.some(bytesLabel(app.mib * 1024 ** 2)),
			Function.constant('–')
		),
		graph: Option.getOrUndefined(Option.map(steps, line => Graph(h, line))),
		key: app.name,
		lead: Option.match(tile, {onNone: () => Mark(h, {symbol: 'server.rack'}), onSome: found => TileIcon(h, found)}),
		note: pipe(
			tile,
			Option.filter(found => found.health !== 'fine'),
			Option.map(found => `${found.figure} ${found.words}`),
			Option.getOrUndefined
		),
		title: Option.match(tile, {onNone: () => app.name, onSome: Struct.get('name')})
	}
}

// What read_resource_history answered: the one app asked for as the page opens it, or the apps found, the heaviest first, under the machine when no app was asked for.
export function resourcesAnswer(
	h: WebHost,
	answer: ResourceAnswer,
	tiles: {readonly apps: Readonly<Record<string, Tile>>; readonly machine: Option.Option<Tile>}
) {
	const rows = AnswerRows(
		h,
		Array.map(answer.apps, app => rowOf(h, answer.sort, app, Record.get(tiles.apps, app.name)))
	)
	return Option.match(answer.app, {
		onNone: () => [...Array.flatMap(Option.toArray(tiles.machine), tile => appsView(h, [tile], {alone: true})), rows],
		onSome: asked => {
			const [first, ...others] = answer.apps
			if (Predicate.isUndefined(first)) {
				// One down for the whole window used nothing, and its tile says why.
				const idle = Record.values(
					Record.filter(tiles.apps, (_, name) => String.includes(String.toLowerCase(name), String.toLowerCase(asked)))
				)
				return Array.isReadonlyArrayEmpty(idle)
					? Empty(h, {title: noneFor('apps', asked)})
					: appsView(h, idle, {alone: idle.length === 1})
			}
			return pipe(
				Record.get(tiles.apps, first.name),
				Option.filter(() => Array.isReadonlyArrayEmpty(others)),
				Option.match({onNone: () => rows, onSome: tile => appsView(h, [tile], {alone: true})})
			)
		}
	})
}
