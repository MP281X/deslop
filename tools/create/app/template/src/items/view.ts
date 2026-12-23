import {Array, Option} from 'effect'

import type {View} from 'effect/ui'

import {noneOf} from '@deslop/components/format'
import {Empty} from '@deslop/components/web/feedback'
import {List} from '@deslop/components/web/list'
import type {ListColumnOptions} from '@deslop/components/web/list'
import type {WebHost} from '@deslop/components/web/page'
import {Mark} from '@deslop/components/web/status'
import {Cell, Meta, TableRow, Text} from '@deslop/components/web/table'

import type {Item} from './contract.ts'
import {SECTIONS} from './shared.ts'

const NAME = {label: 'Item', width: 'minmax(0, 1fr)'} satisfies ListColumnOptions

// The items as rows, or the list's quiet empty state. The page passes the chosen row and what opens one; without them the rows only read, as the MCP view draws them.
export function itemsList(
	h: WebHost,
	list: readonly Item[],
	options: {readonly current?: Option.Option<string>; readonly target?: (item: Item) => View.Input<never>} = {}
) {
	if (Array.isReadonlyArrayEmpty(list)) return Empty(h, {symbol: SECTIONS[0].symbol, title: noneOf('items')})
	return List(h, {
		columns: [NAME],
		current: options.current ?? Option.none(),
		groups: [{key: 'items', rows: list}],
		key: 'items',
		label: 'Items',
		row: item =>
			TableRow(h, {key: item.id}).children(
				Cell(h, NAME, {name: true}).children(
					Mark(h, {symbol: 'doc.text'}),
					options.target?.(item) ?? Text(h, {text: item.title}),
					Meta(h, item.line)
				)
			)
	})
}
