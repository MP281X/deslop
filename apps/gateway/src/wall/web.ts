import {Array, Record} from 'effect'

import {appTitle} from '@deslop/components/components'
import {noneWithin} from '@deslop/components/format'
import {TILE_COLORS, Wall} from '@deslop/components/wall'
import type {Tile} from '@deslop/components/wall'
import {Answer} from '@deslop/components/web/answer'
import type {WebHost} from '@deslop/components/web/page'
import {Graph} from '@deslop/components/web/row'
import {Mark} from '@deslop/components/web/status'
import {WallCard, appIcon, ink} from '@deslop/components/web/wall'

import type {AppSpend, UseRange} from './contract.ts'
import {appOf, costSteps, isPriced, spendText} from './shared.ts'

import {UseSum} from '#ai-metering/contract.ts'
import type {AiHour, AiUse} from '#ai-metering/contract.ts'

// The list_ai_keys card: the screen's own keys, without a character of any key.
export function keysView(h: WebHost, tiles: readonly Tile[]) {
	return WallCard(h, {app: 'gateway', noun: 'keys', wall: Wall.make({tiles})})
}

// The read_ai_use card: what everything cost, then each app, with its line over the range. Tokens and models stay in the answer.
export function useView(
	h: WebHost,
	use: {readonly apps: readonly AppSpend[]; readonly calls: readonly AiHour[]; readonly range: UseRange}
) {
	if (Array.isReadonlyArrayEmpty(use.apps)) {
		return Answer(h, {
			form: 'rows',
			items: [{key: 'none', lead: Mark(h, appIcon('gateway')), title: noneWithin('AI calls', use.range)}]
		})
	}
	function cell(app: string, spent: AiUse, calls: readonly AiHour[]) {
		return {
			graph: isPriced(spent) && Graph(h, costSteps(calls, use.range)),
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
			{
				...cell('gateway', total, use.calls),
				key: 'total',
				label: `All apps, ${spendText(total)} in the last ${use.range}`
			},
			...Array.map(use.apps, spent => {
				const calls = Array.filter(use.calls, call => appOf(call) === spent.app)
				return cell(spent.app, spent, calls)
			})
		]
	})
}
