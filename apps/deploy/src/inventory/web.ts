import {Option, Predicate} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {Mark} from '@deslop/components/web/status'

import type {InventoryItem} from './contract.ts'
import {JOB_SYMBOL, markOf, processMark, symbolOf} from './screen.ts'
import {workloadName} from './shared.ts'

// A workload's mark: our own app's icon, else the brand of the program it runs, else a symbol.
export function cover(h: WebHost, item: InventoryItem) {
	if (item.kind === 'exposure') return Mark(h, {symbol: 'globe'})
	const name = workloadName(item)
	const mark = Option.contains(item.scheduled, true) ? undefined : markOf(name, Option.some(item))
	return Mark(h, {
		...(Predicate.isNotUndefined(mark) && {pale: mark.pale, pixel: mark.pixel, source: mark.source}),
		symbol: Option.contains(item.scheduled, true) ? JOB_SYMBOL : symbolOf(name)
	})
}

// A process's mark: the brand of the program it runs, else a symbol for its kind.
export function processCover(h: WebHost, name: string, title = '') {
	const mark = processMark(name, title)
	return Mark(h, {
		pale: mark.pale,
		...Option.match(mark.source, {onNone: () => ({}), onSome: source => ({source})}),
		symbol: mark.symbol
	})
}
