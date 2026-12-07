import type {Native} from '@effect/ui-native'

import {Array, Option, Schema, pipe} from 'effect'

import type {ExpoUi} from './expo-ui.ts'

import type {SFSymbol, ToolbarOptions} from '#src/shared/model.ts'

export type RailOptions = {
	// The choice binding: the rail reports the id of the stop picked.
	readonly choose: ToolbarOptions['choose']
	// The app's icon, as a data URL, under the status glyphs, a button that reports `id`.
	readonly icon?: {readonly id: string; readonly label: string; readonly source: string}
	// What the app measures, each as a ring `fill` of 0...1 around an SF Symbol.
	readonly rings?: readonly {readonly fill: number; readonly symbol: SFSymbol}[]
	// The slider's stops, the first on top, and the one chosen now, -1 when none of them is.
	readonly selected?: number
	// Each stop is drawn as its glyph, an SF Symbol or a logo as a data URL drawn in the stop's colour; its label is what VoiceOver says and what the choice reports.
	readonly stops?: readonly {readonly glyph: string; readonly label: string}[]
}

// The glyph of each range a time-based screen offers.
export const RANGE_GLYPHS = {
	'1h': 'clock',
	'7d': 'calendar',
	'10m': 'timer',
	'24h': 'sun.max',
	'30d': 'calendar.badge.clock'
} as const

type RailStop = typeof RailStop.Type
const RailStop = Schema.Struct({railStop: Schema.Int})
type RailIcon = typeof RailIcon.Type
const RailIcon = Schema.Struct({railIcon: Schema.Literal(true)})

// The app's rail on the screen's toolbar: on the Duo, its vertical bar beside the content.
export function Rail<M, R = never>(ui: ExpoUi, options: RailOptions, content: Native.NoTextInput<M, R>) {
	const stops = options.stops ?? []
	return options
		.choose(
			ui
				.Group<M>()
				.prop('modifiers', [
					{
						$type: 'rail',
						icon: options.icon?.source,
						iconLabel: options.icon?.label,
						rings: options.rings,
						selected: options.selected,
						stops: options.stops
					}
				]),
			'globalEvent',
			payload => {
				if (Schema.is(RailStop)(payload)) {
					return pipe(
						stops,
						Array.get(payload.railStop),
						Option.map(stop => stop.label)
					)
				}
				if (Schema.is(RailIcon)(payload)) {
					return Option.map(Option.fromUndefinedOr(options.icon), icon => icon.id)
				}
				return Option.none()
			}
		)
		.children(content)
}
