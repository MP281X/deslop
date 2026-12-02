import type {Native} from '@effect/ui-native'

import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {writingField} from '@deslop/components/native/writing-field'

import type {TripsScreen} from '#app'

export function bookingText(h: Native.H<never>, system: ExpoUi, screen: TripsScreen) {
	return system
		.Host<never>()
		.prop('matchContentsVertical', true)
		.children(
			writingField(h, system, {
				disabled: screen.pending,
				input: screen.text,
				key: 'booking-text',
				label: 'Paste booking text',
				value: screen.pastedText
			})
		)
}
