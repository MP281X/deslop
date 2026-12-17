import {Option, Predicate} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {Mark} from '@deslop/components/web/status'

import type {InventoryItem} from './contract.ts'
import {processMark, workloadCover} from './screen.ts'
import {workloadName} from './shared.ts'

// A workload's mark: our own app's icon, else the brand of the program it runs, else a symbol.
export function cover(h: WebHost, item: InventoryItem) {
	if (item.kind === 'exposure') return Mark(h, {symbol: 'globe'})
	const found = workloadCover(workloadName(item), item)
	return Mark(h, {
		...(Predicate.isNotUndefined(found.mark) && {
			pale: found.mark.pale,
			pixel: found.mark.pixel,
			source: found.mark.source
		}),
		symbol: found.symbol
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
