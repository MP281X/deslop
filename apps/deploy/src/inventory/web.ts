import {Predicate} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {Mark} from '@deslop/components/web/status'

import type {AppEntry} from '#overview/screen.ts'

// An entry's mark: our own app's icon, else the brand of the program it runs, else a symbol.
export function cover(h: WebHost, entry: AppEntry) {
	if (entry.group === 'exposures') return Mark(h, {symbol: 'globe'})
	return Mark(h, {
		...(Predicate.isNotUndefined(entry.cover.mark) && {
			pale: entry.cover.mark.pale,
			pixel: entry.cover.mark.pixel,
			source: entry.cover.mark.source
		}),
		symbol: entry.cover.symbol
	})
}
