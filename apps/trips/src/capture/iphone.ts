import {Array, Option} from 'effect'

import type {SheetOptions} from '@deslop/components/model'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {formField} from '@deslop/components/native/writing-field'

import type {TripsScreen} from '#app'

import {bookingInstructions} from '#flights/contract.ts'
import {importButton} from '#flights/screen.ts'
import type {PhoneHost, PhoneLeaf, PhoneUi} from '#itinerary/iphone.ts'

// The sheet that takes a booking: the text pasted or typed, the clipboard's text, or an image or PDF chosen, then Add, with a progress line while it is read.
export function bookingSheet(h: PhoneHost, ui: PhoneUi, system: ExpoUi, screen: TripsScreen) {
	const disabled = {$type: 'disabled', disabled: screen.pending}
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
			screen.submit(
				system
					.Button<never>()
					.key('add')
					.prop('label', importButton(screen.retryImport, 'Add booking'))
					.prop('modifiers', [
						{$type: 'buttonStyle', style: 'borderedProminent'},
						{$type: 'controlSize', size: 'large'},
						{$type: 'disabled', disabled: screen.submitDisabled}
					]),
				'buttonPress'
			),
			screen.pending &&
				system.Progress<never>().key('adding').children(system.Text<never>().prop('text', 'Adding booking…')),
			...Array.fromOption(Option.map(Option.fromUndefinedOr(screen.error), text => ui.notice(h, text))),
			screen.copy(
				system
					.Button<never>()
					.key('paste')
					.prop('label', 'Paste')
					.prop('systemImage', 'doc.on.clipboard')
					.prop('modifiers', [disabled]),
				'buttonPress'
			),
			screen.choose(
				system
					.Button<never>()
					.key('choose')
					.prop('label', 'Choose an image or PDF')
					.prop('systemImage', 'photo')
					.prop('modifiers', [disabled]),
				'buttonPress'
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
