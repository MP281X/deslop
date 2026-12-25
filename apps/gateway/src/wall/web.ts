import {Array, Option, Struct, pipe} from 'effect'

import {appTitle} from '@deslop/components/components'
import {compactCountFormat, noneWithin} from '@deslop/components/format'
import {Tile} from '@deslop/components/wall'
import {AnswerRows, Told} from '@deslop/components/web/answer'
import {Empty} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Mark} from '@deslop/components/web/status'
import {WallCard, appIcon} from '@deslop/components/web/wall'

import type {AppSpend, UseRange} from './contract.ts'
import {spendText} from './shared.ts'

// The list_ai_keys card: the screen's own keys, without a character of any key.
export function keysView(h: WebHost, tiles: readonly Tile[]) {
	return WallCard(h, {
		app: 'gateway',
		count: Array.countBy(tiles, tile => !tile.dimmed),
		noun: 'keys',
		tiles: Array.map(tiles, tile => Tile.make({...Struct.omit(tile, ['facts']), facts: []}))
	})
}

// The read_ai_use card: a line an app, with what it spent and on which models.
export function useView(h: WebHost, apps: readonly AppSpend[], range: UseRange) {
	if (Array.isReadonlyArrayEmpty(apps)) return Empty(h, {title: noneWithin('AI calls', range)})
	return AnswerRows(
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
	)
}
