import {Array, Filter, HashSet, Number, Option, Struct, pipe} from 'effect'
import type {DateTime} from 'effect'

import {APP_NAMES} from '@deslop/components/apps'
import {appTitle} from '@deslop/components/components'
import {HOURS, Tile, TileId, TileMark} from '@deslop/components/wall'

import {byApp, byModel, dayOf, isFree, inLastDay, monthOf, partsOf, spendText} from './shared.ts'

import {UseSum} from '#ai-metering/contract.ts'
import type {AiHour} from '#ai-metering/contract.ts'

// An app uses far more than its usual when its last day cost this many times its average day before, and more than small change. A usual takes some days of spending to know; until then a day is odd from `unknown` dollars.
const ODD = {days: 3, times: 5, unknown: 5, usd: 1} as const

const NAMES = HashSet.fromIterable<string>(APP_NAMES)

// What stands for the name an app gave, which the catalog may not know.
export function appFace(name: string) {
	return {
		mark: Option.some(
			HashSet.has(NAMES, name) ? TileMark.cases.App.make({app: name}) : TileMark.cases.Symbol.make({symbol: 'app'})
		),
		name: appTitle(name)
	}
}

// The same comparison drives the wall and the alert, without drawing a wall to send one.
export function spendOf(calls: readonly AiHour[]) {
	const [latest, earlier] = Array.partition(calls, Filter.fromPredicate(inLastDay))
	const day = UseSum.combineAll(latest)
	const days = Array.reduce(earlier, 0, (most, call) => Number.max(most, Math.floor(call.ago / HOURS)))
	// How many times its usual day the last one cost.
	const times = pipe(
		day.costUsd * days,
		Number.divide(UseSum.combineAll(earlier).costUsd),
		Option.filter(() => days >= ODD.days)
	)
	const odd = Option.match(times, {
		onNone: () => day.costUsd >= ODD.unknown,
		onSome: found => found >= ODD.times && day.costUsd >= ODD.usd
	})
	return {
		day,
		multiple: pipe(
			times,
			Option.filter(() => odd),
			Option.map(found => `${Number.round(found, found < 10 ? 1 : 0)}×`)
		),
		odd
	}
}

// A tile for each app that used AI in the last thirty days, the most spent first.
export function appTiles(calls: readonly AiHour[], now: DateTime.Utc) {
	return pipe(
		calls,
		byApp,
		Array.map(app => {
			const spend = spendOf(app.calls)
			return Tile.make({
				...dayOf(app.calls, {
					amount: Struct.get('costUsd'),
					// The hours that did it, not the ordinary ones among them.
					health: hour => (spend.odd && hour.amount > spend.day.costUsd / HOURS / 2 ? 'odd' : 'fine'),
					label: '24h',
					now,
					text: hour => spendText(UseSum.combineAll(hour))
				}),
				facts: [],
				health: spend.odd ? 'odd' : 'fine',
				id: TileId.make(app.name),
				// An app of the catalog is known by its id, also to an iPhone app that has no mark for one yet.
				mark: Option.liftPredicate(TileMark.cases.Symbol.make({symbol: 'app'}), () => !HashSet.has(NAMES, app.name)),
				measures: [monthOf(app.calls, now)],
				name: appTitle(app.name),
				// Each model under the logo of whoever the calls were paid to.
				parts: partsOf(byModel(app.calls), model => ({
					mark: pipe(
						Array.head(model.calls),
						Option.flatMap(Struct.get('provider')),
						Option.map(brand => TileMark.cases.Brand.make({brand}))
					),
					name: model.name
				})),
				quiet: isFree(spend.day),
				...Option.match(spend.multiple, {
					onNone: () => ({brief: Option.some(spendText(spend.day)), figure: spendText(spend.day), words: '24h'}),
					onSome: figure => ({cause: Option.some(`${spendText(spend.day)} in 24h`), figure, words: 'its usual'})
				})
			})
		})
	)
}
