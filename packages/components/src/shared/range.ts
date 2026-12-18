import {Array, Option, Schema} from 'effect'

import {rangeLabel} from './format.ts'
import {Control} from './model.ts'
import type {ToolbarOptions} from './model.ts'

// The spans a page's range menu may offer, shortest first; a page offers the ones its data holds.
export type Range = typeof Range.Type
export const Range = Schema.Literals(['10m', '1h', '24h', '7d', '30d'])

// A page's one range menu, in its header on the web and under its title on the iPhone: the spans it offers, the one shown, and how a pick reaches the screen by the span's id, such as `7d`.
export type RangeOptions = {
	readonly choose: ToolbarOptions['choose']
	readonly ranges: Array.NonEmptyReadonlyArray<Range>
	readonly selected: Range
}

// The menu both platforms draw: named by the span shown, such as `30 d`, its spans as checked choices.
export function rangeMenu(options: RangeOptions) {
	return Control.cases.Menu.make({
		id: 'range',
		items: Array.map(options.ranges, range =>
			Control.cases.Choice.make({checked: range === options.selected, id: range, label: rangeLabel(range)})
		),
		label: rangeLabel(options.selected),
		nativeSymbol: Option.some('calendar'),
		symbol: Option.some('calendar')
	})
}
