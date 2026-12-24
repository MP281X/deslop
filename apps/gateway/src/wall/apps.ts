import {Array, Filter, HashSet, Number, Option, Struct, pipe} from 'effect'

import {APP_NAMES} from '@deslop/components/apps'
import {appTitle} from '@deslop/components/components'
import {HOURS, Tile, TileId, TileMark} from '@deslop/components/wall'

import {byApp, byModel, hoursOf, isToday, peakOf, spendText} from './shared.ts'

import {UseSum} from '#ai-metering/contract.ts'
import type {AiHour} from '#ai-metering/contract.ts'

// An app uses far more than its usual when its last day cost this many times its average day before, and more than small change. A usual takes some days of spending to know; until then a day is odd from `unknown` dollars.
const ODD = {days: 3, times: 5, unknown: 5, usd: 1} as const

const NAMES = HashSet.fromIterable<string>(APP_NAMES)

// A tile for each app that used AI in the last thirty days, the most spent first.
export function appTiles(calls: readonly AiHour[]) {
	return pipe(
		calls,
		byApp,
		Array.map(app => {
			const [latest, earlier] = Array.partition(app.calls, Filter.fromPredicate(isToday))
			const today = UseSum.combineAll(latest)
			const days = Array.reduce(earlier, 0, (most, call) => Number.max(most, Math.floor(call.ago / HOURS)))
			// How many times its usual day the last one cost.
			const times = pipe(
				today.costUsd * days,
				Number.divide(UseSum.combineAll(earlier).costUsd),
				Option.filter(() => days >= ODD.days)
			)
			const odd = Option.match(times, {
				onNone: () => today.costUsd >= ODD.unknown,
				onSome: found => found >= ODD.times && today.costUsd >= ODD.usd
			})
			const shared = {
				counted: Option.some({
					label: 'Cost',
					peak: peakOf(app.calls, Struct.get('costUsd'), hour => spendText(UseSum.combineAll(hour)))
				}),
				facts: [
					{label: '30 days', value: spendText(app.use)},
					...Array.map(byModel(app.calls), model => ({label: model.name, value: spendText(model)}))
				],
				hours: hoursOf(app.calls, Struct.get('costUsd'), hour =>
					// The hours that did it, not the ordinary ones among them.
					odd && hour.amount > today.costUsd / HOURS / 2 ? 'odd' : 'fine'
				),
				id: TileId.make(app.name),
				mark: Option.liftPredicate(TileMark.cases.Symbol.make({symbol: 'app'}), () => !HashSet.has(NAMES, app.name)),
				name: appTitle(app.name)
			}
			return pipe(
				times,
				Option.filter(() => odd),
				Option.match({
					onNone: () =>
						Tile.make({
							...shared,
							brief: Option.some(spendText(today)),
							figure: spendText(today),
							health: odd ? 'odd' : 'fine',
							words: 'today'
						}),
					onSome: found =>
						Tile.make({
							...shared,
							cause: Option.some(`${spendText(today)} today`),
							figure: `${Number.round(found, found < 10 ? 1 : 0)}×`,
							health: 'odd',
							words: 'its usual'
						})
				})
			)
		})
	)
}
