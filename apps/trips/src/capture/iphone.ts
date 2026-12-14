import {Option, Predicate, String} from 'effect'

import {Control, SheetKind} from '@deslop/components/model'
import type {SheetOptions} from '@deslop/components/model'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {Modifier} from '@deslop/components/native/modifiers'
import type {Content} from '@deslop/components/native/pane'
import {systemText} from '@deslop/components/native/recycled'
import {system} from '@deslop/components/native/swift-ui'
import {formField} from '@deslop/components/native/writing-field'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import type {TripsScreen} from '#app'

import {SUBMIT_TYPED} from '#workspace/screen.ts'

const LINE = [Modifier.cases.font.make({textStyle: Option.some('subheadline'), weight: Option.some('medium')})]

// The share queue's one status line under the list, a glass toast while a shared booking is read: a failure first, in the error colour with Retry, or with a close when the server refused it for good; else the spinner while one is on its way. The leg then lands in its day.
export function shareStatus(screen: TripsScreen, scheme: Scheme) {
	const error = Modifier.cases.foregroundStyle.make({style: iphonePalettes[scheme].error})
	return Option.match(screen.shares.failed, {
		onNone: () =>
			screen.shares.sending > 0 &&
			system
				.Stack<never>()
				.key('share-status')
				.prop('spacing', 10)
				.children(
					system.Progress<never>().key('sending'),
					system
						.Text<never>()
						.prop('text', screen.shares.sending === 1 ? 'Adding booking…' : `Adding ${screen.shares.sending} bookings…`)
						.prop('modifiers', [...LINE, Modifier.cases.contentTransition.make({transitionType: 'numericText'})])
				),
		onSome: share =>
			system
				.Stack<never>()
				.key('share-status')
				.prop('spacing', 10)
				.children(
					system
						.Image<never>()
						.prop('systemName', 'exclamationmark.triangle.fill')
						.prop('color', iphonePalettes[scheme].error)
						.prop('size', 15),
					system
						.Text<never>()
						.prop(
							'text',
							share.state === 'refused' && !String.isEmpty(share.cause) ? share.cause : 'Couldn’t add booking'
						)
						.prop('modifiers', [...LINE, error, Modifier.cases.lineLimit.make({limit: 2})]),
					share.state === 'refused'
						? screen.dropShare(
								system
									.Button<never>()
									.key('drop')
									.prop('label', 'Close')
									.prop('systemImage', 'xmark')
									.prop('modifiers', [Modifier.cases.labelStyle.make({style: 'iconOnly'})]),
								'buttonPress',
								share.id
							)
						: screen.retryShare(
								system
									.Button<never>()
									.key('retry')
									.prop('label', 'Retry')
									.prop('modifiers', [
										Modifier.cases.font.make({textStyle: Option.some('subheadline'), weight: Option.some('semibold')}),
										Modifier.cases.tint.make({tint: iphonePalettes[scheme].ink})
									]),
								'buttonPress',
								share.id
							)
				)
	})
}

function typedText(payload: unknown) {
	if (Predicate.hasProperty(payload, 'value') && Predicate.isString(payload.value)) return Option.some(payload.value)
	return Option.none<string>()
}

// Add's sheet: booking text typed or pasted, added by its ✓; a file comes from the share sheet. A failure stays in the sheet under the text, which is kept to correct.
export function bookingSheet(h: PhoneHost, screen: TripsScreen, scheme: Scheme) {
	return {
		body: system.Group<never>().children(
			formField(h, system, {
				autoFocus: true,
				disabled: screen.pending,
				input: (el, event) => screen.typeBooking(el, event, typedText),
				key: 'booking-text',
				label: 'Booking text',
				placeholder: 'ZA 1471 VCE–FCO 20 Dec 09:15',
				title: 'Paste booking text, or share an email, PDF or Wallet pass to Trips.',
				value: screen.typed
			}),
			Option.getOrUndefined(
				Option.map(screen.error, text =>
					system
						.Section<never>()
						.key('error')
						.children(
							system
								.Slot<never>()
								.prop('name', 'content')
								.children(
									systemText<never>(system, text, 'footnote').prop('modifiers', [
										Modifier.cases.font.make({textStyle: Option.some('footnote')}),
										Modifier.cases.foregroundStyle.make({style: iphonePalettes[scheme].error})
									])
								)
						)
				)
			)
		),
		dismiss: screen.cancel,
		kind: SheetKind.cases.Form.make({
			pending: screen.pending,
			toolbar: {
				actions: [
					Control.cases.Command.make({
						disabled: screen.pending || String.isEmpty(String.trim(screen.typed)),
						id: SUBMIT_TYPED,
						label: 'Add',
						symbol: Option.some('checkmark')
					})
				],
				choose: screen.toolbar.choose
			}
		}),
		label: 'Add Booking',
		open: screen.pasteOpen
	} satisfies SheetOptions<Content<never>>
}
