import {Array, Boolean, Function, Option} from 'effect'

import type {SheetOptions} from '@deslop/components/model'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {formField} from '@deslop/components/native/writing-field'

import type {TripsScreen} from '#app'

import {bookingInstructions} from '#flights/contract.ts'
import {importButton} from '#flights/screen.ts'
import type {PhoneHost, PhoneLeaf, PhoneUi} from '#itinerary/iphone.ts'

// The sheet that takes a booking: pasted text, or an image or PDF chosen, with its Close and Add in the bar.
export function bookingSheet(h: PhoneHost, ui: PhoneUi, system: ExpoUi, screen: TripsScreen) {
	return {
		actions: [],
		body: [
			system
				.Host<never>()
				.prop('matchContentsVertical', true)
				.children(
					formField(h, system, {
						disabled: screen.pending,
						input: screen.text,
						key: 'booking-text',
						label: 'Paste booking text',
						lines: 4,
						placeholder: 'Paste booking text',
						value: screen.pastedText
					})
				),
			ui.caption(h, bookingInstructions),
			ui.button(h, {disabled: screen.pending, label: 'Choose an image or PDF', press: screen.choose}),
			...Array.fromOption(Option.map(Option.fromUndefinedOr(screen.error), text => ui.notice(h, text)))
		],
		dismiss: screen.cancel,
		height: 0.6,
		label: 'Add booking',
		open: screen.pasteOpen,
		pending: screen.pending,
		toolbar: {
			actions: [
				{disabled: screen.pending, id: 'close', label: 'Close', symbol: 'xmark'},
				{
					disabled: screen.submitDisabled,
					id: 'import',
					label: importButton(
						screen.retryImport,
						Boolean.match(screen.pending, {
							onFalse: Function.constant('Add booking'),
							onTrue: Function.constant('Adding…')
						})
					),
					symbol: 'checkmark'
				}
			],
			choose: (el, event, idOf) => screen.chooseBooking(el, event, idOf)
		}
	} satisfies SheetOptions<PhoneLeaf>
}
