import {Array, Option, Struct} from 'effect'

import {countFormat} from '@deslop/components/format'
import {figureWidget} from '@deslop/components/widget'

import type {Stand} from './tiles.ts'
import type {Verdict} from './trouble.ts'

export function deployWidget(read: {readonly rows: readonly Verdict[]; readonly stands: readonly Stand[]}) {
	const apps = Array.filter(read.rows, row => Option.isSome(row.item.app))
	const tiles = Array.map(read.stands, Struct.get('tile'))
	const up = Array.countBy(apps, row => Option.contains(row.running, true))
	return figureWidget(
		Array.filter(tiles, tile => Option.isNone(tile.within)),
		{
			figure: Array.some(apps, row => Option.isNone(row.running)) ? '–' : countFormat.format(up),
			keepCount: true,
			words: 'up'
		},
		Array.map(apps, row => ({health: row.health, much: row.stale ? 0 : 1}))
	)
}
