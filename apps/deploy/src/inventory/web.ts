import {Option, Predicate} from 'effect'

import type {Tone} from '@deslop/components/tokens'
import type {WebHost} from '@deslop/components/web/page'
import {LogoTile} from '@deslop/components/web/tile'

import type {InventoryItem} from './contract.ts'
import {markOf, symbolOf} from './screen.ts'
import {workloadName} from './shared.ts'

// A workload's logo on the neutral tile: our own app's icon, else the brand of the program it runs, else a symbol. A list row marks the tile's corner with what needs a look: a state dot, else a recorded start.
export function cover(
	h: WebHost,
	item: InventoryItem,
	corner: {readonly badge?: 'arrow.clockwise' | undefined; readonly state?: Tone | undefined} = {}
) {
	if (item.kind === 'exposure') return LogoTile(h, {symbol: 'globe'})
	const name = workloadName(item)
	const mark = markOf(name, Option.some(item))
	return LogoTile(h, {
		...(Predicate.isNotUndefined(mark) && {pale: mark.pale, pixel: mark.pixel, source: mark.source}),
		...(Predicate.isNotUndefined(corner.state) ? {state: corner.state} : {}),
		...(Predicate.isUndefined(corner.state) && Predicate.isNotUndefined(corner.badge) ? {badge: corner.badge} : {}),
		symbol: Option.contains(item.scheduled, true) ? 'arrow.clockwise' : symbolOf(name)
	})
}
