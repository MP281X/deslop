import {Array, DateTime, Function, Option, Record} from 'effect'

import {appTitle} from '@deslop/components/components'
import {noneOf} from '@deslop/components/format'
import {TILE_COLORS, Wall} from '@deslop/components/wall'
import type {Tile} from '@deslop/components/wall'
import {Answer} from '@deslop/components/web/answer'
import type {WebHost} from '@deslop/components/web/page'
import {Graph} from '@deslop/components/web/row'
import {Mark} from '@deslop/components/web/status'
import {WallCard, appIcon, ink} from '@deslop/components/web/wall'

import type {AppSpend, UseRange} from './contract.ts'
import {costSteps, isPriced, spendText} from './shared.ts'

import {UseSum} from '#ai-metering/contract.ts'
import type {AiUse} from '#ai-metering/contract.ts'

// The list_ai_keys card: the screen's own keys, without a character of any key.
export function keysView(h: WebHost, tiles: readonly Tile[]) {
	return WallCard(h, {app: 'gateway', noun: 'keys', wall: Wall.make({tiles})})
}

// The read_ai_use card: what everything cost, then each app, with its line over the range. Tokens and models stay in the answer.
export function useView(
	h: WebHost,
	use: {
		readonly apps: readonly AppSpend[]
		readonly costsUsd: AppSpend['costsUsd']
		readonly range: UseRange
		readonly since: Option.Option<DateTime.Utc>
		readonly until: Option.Option<DateTime.Utc>
	}
) {
	const period =
		Option.match(use.since, {
			onNone: () => `in the last ${use.range}`,
			onSome: at => `since ${DateTime.formatIso(at)}`
		}) + Option.match(use.until, {onNone: Function.constant(''), onSome: at => ` until ${DateTime.formatIso(at)}`})
	if (Array.isReadonlyArrayEmpty(use.apps)) {
		return Answer(h, {
			form: 'rows',
			items: [{key: 'none', lead: Mark(h, appIcon('gateway')), title: `${noneOf('AI calls')} ${period}`}]
		})
	}
	function cell(app: string, spent: AiUse, costs: AppSpend['costsUsd']) {
		return {
			graph: isPriced(spent) && Graph(h, costSteps(costs)),
			key: app,
			lead: Mark(h, appIcon(app)),
			line: {text: spendText(spent)},
			style: ink(Record.get(TILE_COLORS, app)),
			title: appTitle(app)
		}
	}
	const total = UseSum.combineAll(use.apps)
	return Answer(h, {
		form: 'grid',
		items: [
			{...cell('gateway', total, use.costsUsd), key: 'total', label: `All apps, ${spendText(total)} ${period}`},
			...Array.map(use.apps, spent => cell(spent.app, spent, spent.costsUsd))
		]
	})
}
