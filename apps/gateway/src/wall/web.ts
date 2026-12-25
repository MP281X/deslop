import {Array, Function} from 'effect'

import {appTitle} from '@deslop/components/components'
import {compactCountFormat, noneWithin} from '@deslop/components/format'
import {Wall} from '@deslop/components/wall'
import type {Tile} from '@deslop/components/wall'
import {Answer} from '@deslop/components/web/answer'
import type {WebHost} from '@deslop/components/web/page'
import {Mark} from '@deslop/components/web/status'
import {WallCard, appIcon} from '@deslop/components/web/wall'

import type {AppSpend, UseRange} from './contract.ts'
import {spendText} from './shared.ts'

import {UseSum} from '#ai-metering/contract.ts'
import type {AiUse} from '#ai-metering/contract.ts'

function tokensText(use: AiUse) {
	return `${use.tokensUncertain ? '~' : ''}${compactCountFormat.format(use.tokens)} tokens`
}

// The list_ai_keys card: the screen's own keys, without a character of any key.
export function keysView(h: WebHost, tiles: readonly Tile[]) {
	return WallCard(h, {app: 'gateway', noun: 'keys', wall: Wall.make({tiles})})
}

// The read_ai_use card: what everything cost, then each app with the model it spent most on.
export function useView(h: WebHost, apps: readonly AppSpend[], range: UseRange) {
	if (Array.isReadonlyArrayEmpty(apps)) {
		return Answer(h, {
			form: 'rows',
			items: [{key: 'none', lead: Mark(h, appIcon('gateway')), title: noneWithin('AI calls', range)}]
		})
	}
	const spent = Array.map(apps, app => ({
		end: {text: spendText(app)},
		key: app.app,
		lead: Mark(h, appIcon(app.app)),
		line: Array.matchLeft(app.models, {
			onEmpty: Function.constUndefined,
			onNonEmpty: (most, others) => ({
				text: `${most.name} ${spendText(most)}${Array.isReadonlyArrayNonEmpty(others) ? ` · ${others.length} more` : ''}`
			})
		}),
		note: tokensText(app),
		title: appTitle(app.app)
	}))
	const total = UseSum.combineAll(apps)
	return Answer(h, {
		form: 'rows',
		items: [
			{
				end: {text: spendText(total)},
				key: 'total',
				lead: Mark(h, appIcon('gateway')),
				note: tokensText(total),
				title: `Last ${range}`
			},
			...spent
		]
	})
}
