import type {Native} from '@effect/ui-native'

import {Schema} from 'effect'

import type {ExpoUi} from './expo-ui.ts'

import type {ToolbarOptions} from '#src/shared/model.ts'

export type RailOptions = {
	// The choice binding: the rail reports the id of the stop picked.
	readonly choose: ToolbarOptions['choose']
	// An SF Symbol, or a logo as a data URL drawn in the stop's colour, for each stop, in place of its label, which stays what VoiceOver says.
	readonly glyphs?: readonly string[]
	// The app's icon, as a data URL, under the status glyphs, a button that reports `id`.
	readonly icon?: {readonly id: string; readonly label: string; readonly source: string}
	// What the app measures, each as a ring `fill` of 0...1 around an SF Symbol.
	readonly rings?: readonly {readonly fill: number; readonly symbol: string}[]
	// The slider's stops, the first on top, and the one chosen now, -1 when none of them is.
	readonly selected?: number
	readonly stops?: readonly string[]
}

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
						glyphs: options.glyphs,
						icon: options.icon?.source,
						iconLabel: options.icon?.label,
						rings: options.rings,
						selected: options.selected,
						stops: options.stops
					}
				]),
			'globalEvent',
			payload => {
				if (Schema.is(RailStop)(payload)) return stops[payload.railStop]
				if (Schema.is(RailIcon)(payload)) return options.icon?.id
				return undefined
			}
		)
		.children(content)
}
