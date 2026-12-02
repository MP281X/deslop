import type {Native} from '@effect/ui-native'

import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {NativeField} from '@deslop/components/native/search-binding'

import type {TripsScreen} from '#app'

export function bookingText(h: Native.H<never>, system: ExpoUi, screen: TripsScreen) {
	return system
		.Host<never>()
		.prop('matchContentsVertical', true)
		.children(
			NativeField(h, {
				key: 'booking-text',
				view: field =>
					field.bind(
						screen.text(
							system
								.Field<never>()
								.prop('axis', 'vertical')
								.prop('text', field.id)
								.prop('placeholder', 'Paste booking text')
								.prop('modifiers', [
									{$type: 'frame', alignment: 'topLeading', minHeight: 84},
									{$type: 'accessibilityLabel', label: 'Paste booking text'},
									{$type: 'disabled', disabled: screen.pending}
								]),
							'textChange'
						),
						screen.pastedText
					)
			})
		)
}
