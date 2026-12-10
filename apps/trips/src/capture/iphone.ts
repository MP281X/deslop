import {Array, Option} from 'effect'

import type {SheetOptions} from '@deslop/components/model'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {Modifier} from '@deslop/components/native/modifiers'
import type {SwiftUI} from '@deslop/components/native/swift-ui'

import type {TripsScreen} from '#app'

import {bookingInstructions} from '#flights/contract.ts'
import type {PhoneLeaf, PhoneUi} from '#itinerary/iphone.ts'

// The sheet that takes a booking: an image or PDF chosen, with a progress line while it is read; copied text is offered on the home.
export function bookingSheet(h: PhoneHost, ui: PhoneUi, system: SwiftUI, screen: TripsScreen) {
	const disabled = Modifier.cases.disabled.make({disabled: screen.pending})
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
		pending: screen.pending
	} satisfies SheetOptions<PhoneLeaf>
}
