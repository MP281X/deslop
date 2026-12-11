import {Option} from 'effect'

import {Modifier} from '@deslop/components/native/modifiers'
import {system} from '@deslop/components/native/swift-ui'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {TripsScreen} from '#app'

const LINE = [Modifier.cases.font.make({textStyle: Option.some('subheadline'), weight: Option.some('medium')})]

// The share queue's one status line under the list, a glass toast while a shared booking is read: a failure first, in the error colour with Retry, or with a close when the server refused it for good; else the spinner while one is on its way. The leg then lands in its day.
export function shareStatus(screen: TripsScreen, scheme: Scheme) {
	const error = Modifier.cases.foregroundStyle.make({style: palettes[scheme].error})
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
						.prop('color', palettes[scheme].error)
						.prop('size', 15),
					system
						.Text<never>()
						.prop('text', share.state === 'refused' && share.cause !== '' ? share.cause : 'Couldn’t add booking')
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
										Modifier.cases.tint.make({tint: palettes[scheme].accent.trips})
									]),
								'buttonPress',
								share.id
							)
				)
	})
}
