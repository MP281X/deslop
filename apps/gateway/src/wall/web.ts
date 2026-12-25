import {Array, Option, Struct, pipe} from 'effect'

import {appTitle} from '@deslop/components/components'
import {compactCountFormat, noneWithin} from '@deslop/components/format'
import {Tile} from '@deslop/components/wall'
import {AnswerCard, AnswerRows, Told} from '@deslop/components/web/answer'
import type {WebHost} from '@deslop/components/web/page'
import {Mark} from '@deslop/components/web/status'
import {WallCard, appIcon} from '@deslop/components/web/wall'

import type {AppSpend, UseRange} from './contract.ts'
import {spendText} from './shared.ts'

import {UseSum} from '#ai-metering/contract.ts'

// The list_ai_keys card: the screen's own keys, without a character of any key.
export function keysView(h: WebHost, tiles: readonly Tile[]) {
	return WallCard(h, {
		app: 'gateway',
		count: Array.countBy(tiles, tile => !tile.dimmed),
		noun: 'keys',
		tiles: Array.map(tiles, tile => Tile.make({...Struct.omit(tile, ['facts']), facts: []}))
	})
}

// The read_ai_use card: one grey line with the total spent and tokens; a tap opens each app and model.
export function useView(h: WebHost, apps: readonly AppSpend[], range: UseRange) {
	if (!Array.isReadonlyArrayNonEmpty(apps)) {
		return AnswerCard(h, {headline: noneWithin('AI calls', range), marks: [Mark(h, appIcon('gateway'))]})
	}
	const total = UseSum.combineAll(apps)
	const only = apps.length === 1 ? `${appTitle(apps[0].app)} ` : ''
	return AnswerCard(h, {
		body: AnswerRows(
			h,
			Array.map(apps, app => ({
				end: Told(h, {text: spendText(app), tone: Option.none()}),
				key: app.app,
				lead: Mark(h, appIcon(app.app)),
				line: pipe(
					app.models,
					Array.map(model => `${model.name} ${spendText(model)}`),
					Array.join(' · ')
				),
				note: `${app.tokensUncertain ? '~' : ''}${compactCountFormat.format(app.tokens)} tokens`,
				title: appTitle(app.app)
			}))
		),
		detail: `${total.tokensUncertain ? '~' : ''}${compactCountFormat.format(total.tokens)} tokens`,
		headline: `${only}${spendText(total)} in ${range}`,
		marks: pipe(
			apps,
			Array.take(6),
			Array.map(app => Mark(h, appIcon(app.app)))
		)
	})
}
