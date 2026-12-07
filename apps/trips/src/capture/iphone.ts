import {Array, Option} from 'effect'

import type {SheetOptions} from '@deslop/components/model'
import type {ExpoUi} from '@deslop/components/native/expo-ui'

import type {TripsScreen} from '#app'

import {bookingInstructions} from '#flights/contract.ts'
import type {PhoneHost, PhoneLeaf, PhoneUi} from '#itinerary/iphone.ts'

// The sheet that takes a booking: an image or PDF chosen, with a progress line while it is read; copied text is offered on the home.
export function bookingSheet(h: PhoneHost, ui: PhoneUi, system: ExpoUi, screen: TripsScreen) {
	const disabled = {$type: 'disabled', disabled: screen.pending}
	return {
		actions: [],
		body: [
			screen.pending &&
				system.Progress<never>().key('adding').children(system.Text<never>().prop('text', 'Adding booking…')),
			...Array.fromOption(Option.map(screen.error, text => ui.notice(h, text, Option.none()))),
			screen.choose(
				system
					.Button<never>()
					.key('choose')
					.prop('label', 'Choose an image or PDF')
					.prop('systemImage', 'photo')
					.prop('modifiers', [disabled]),
				'buttonPress',
				Option.none()
			),
			ui.caption(h, bookingInstructions)
		],
		dismiss: screen.cancel,
		height: 0.6,
		label: 'Add booking',
		open: screen.pasteOpen,
		pending: screen.pending,
		toolbar: {
			actions: [{disabled: screen.pending, id: 'close', label: 'Close', symbol: 'xmark'}],
			choose: screen.chooseBooking
		}
	} satisfies SheetOptions<PhoneLeaf>
}
