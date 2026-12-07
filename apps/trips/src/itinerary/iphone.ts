import type {Native} from '@effect/ui-native'

import {Array, Option} from 'effect'

import type {View} from 'effect/ui'

import type {Components} from '@deslop/components/components'
import type {PaneLeaf, SheetOptions} from '@deslop/components/model'
import type {ExpoUi} from '@deslop/components/native/expo-ui'

import type {TripsScreen} from '#app'

import {travelOptions} from '#flights/shared.ts'
import {travelCaption} from '#itinerary/screen.ts'
import type {TravelQuestion} from '#itinerary/screen.ts'

export type PhoneHost = Native.H<never>
export type PhoneLeaf = PaneLeaf<Native.NoTextInput<never>>
export type PhoneUi = Components<PhoneHost, PhoneLeaf, View.Content<never>>

// The sheet that asks how long the way to an airport takes: the times as one choice, the saved one marked, and the airport named.
export function timeSheet(host: PhoneHost, ui: PhoneUi, system: ExpoUi, screen: TripsScreen, question: TravelQuestion) {
	return {
		actions: [],
		body: [
			screen.chooseTime(
				system
					.Picker<never>()
					.key('airport-time')
					.prop('label', `Time to ${question.place}`)
					.prop('selection', Option.getOrUndefined(Option.map(question.minutes, minutes => `${minutes}`)))
					.prop('modifiers', [{$type: 'pickerStyle', style: 'inline'}])
					.children(
						system
							.Slot<never>()
							.prop('name', 'content')
							.children(
								Array.map(travelOptions(question.minutes), option =>
									system
										.Text<never>()
										.key(`${option.minutes}`)
										.prop('text', option.label)
										.prop('modifiers', [{$type: 'tag', tag: `${option.minutes}`}])
								)
							)
					),
				'selectionChange'
			),
			ui.caption(host, travelCaption(question))
		],
		dismiss: screen.dismiss,
		height: 0.7,
		label: question.place,
		open: true
	} satisfies SheetOptions<PhoneLeaf>
}
