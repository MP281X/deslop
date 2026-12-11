import {Array, Option} from 'effect'

import type {SheetOptions} from '@deslop/components/model'
import type {PhoneHost} from '@deslop/components/native/grouped'
import type {SwiftUI} from '@deslop/components/native/swift-ui'

import type {TripsScreen} from '#app'

import {bookingInstructions} from '#flights/contract.ts'
import type {PhoneLeaf, PhoneUi} from '#itinerary/iphone.ts'

// The sheet a copied booking opens while it is read: a progress line, what went wrong, and how bookings arrive.
export function bookingSheet(h: PhoneHost, ui: PhoneUi, system: SwiftUI, screen: TripsScreen) {
	return {
		actions: [],
		body: [
			screen.pending &&
				system.Progress<never>().key('adding').children(system.Text<never>().prop('text', 'Adding booking…')),
			...Array.fromOption(Option.map(screen.error, text => ui.notice(h, text))),
			ui.caption(h, bookingInstructions)
		],
		dismiss: screen.cancel,
		height: 0.6,
		label: 'Add booking',
		open: screen.pasteOpen,
		pending: screen.pending
	} satisfies SheetOptions<PhoneLeaf>
}
