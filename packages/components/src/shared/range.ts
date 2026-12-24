import {Array, Duration, Option, Schema, String, Struct, pipe} from 'effect'

import {Control} from './model.ts'
import type {SymbolName, ToolbarOptions} from './model.ts'

// The spans a page's range menu may offer, shortest first; a page offers the ones its data holds.
export type Range = typeof Range.Type
export const Range = Schema.Literals(['10m', '1h', '24h', '7d', '30d'])

export const RANGE_DURATIONS: Record<Range, Duration.Duration> = {
	'1h': Duration.hours(1),
	'7d': Duration.days(7),
	'10m': Duration.minutes(10),
	'24h': Duration.days(1),
	'30d': Duration.days(30)
}

// A page's one range menu, in its header on the web and in the sidebar on the iPhone: the spans it offers, the one shown, and how a pick reaches the screen by the span's id, such as `7d`.
export type RangeOptions = {
	readonly choose: ToolbarOptions['choose']
	readonly ranges: Array.NonEmptyReadonlyArray<Range>
	readonly selected: Range
}

// A page's pick menu, beside its range: what it narrows to, such as one app's logs, with every choice and the one shown; how a pick reaches the screen by the choice's id.
export type PickOptions = {
	readonly choices: Array.NonEmptyReadonlyArray<{readonly id: string; readonly label: string}>
	readonly choose: ToolbarOptions['choose']
	// What the choices are, such as `App`: the menu's name, with the choice shown after it.
	readonly name: string
	readonly selected: string
	readonly symbol: SymbolName
}

// The menu both platforms draw for a pick: named by the choice shown, its choices checked.
export function pickMenu(options: PickOptions) {
	const shown = Array.findFirst(options.choices, choice => choice.id === options.selected)
	return Control.cases.Menu.make({
		id: String.toLowerCase(options.name),
		items: Array.map(options.choices, choice =>
			Control.cases.Choice.make({checked: choice.id === options.selected, id: choice.id, label: choice.label})
		),
		label: pipe(
			shown,
			Option.map(Struct.get('label')),
			Option.getOrElse(() => options.name)
		),
		nativeSymbol: Option.some(options.symbol),
		symbol: Option.some(options.symbol)
	})
}

// The range menu as a pick: named by the span shown, such as `30d`, its spans as checked choices.
export function rangePick(options: RangeOptions): PickOptions {
	return {
		choices: Array.map(options.ranges, range => ({id: range, label: range})),
		choose: options.choose,
		name: 'Range',
		selected: options.selected,
		symbol: 'calendar'
	}
}
