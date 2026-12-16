import {Array, Option} from 'effect'

import {Modifier} from '@deslop/components/native/modifiers'
import {fact, rowAction, section} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import type {TripsScreen} from '#app'

import type {QueuedShare} from '#flights/screen.ts'

const LINE = [Modifier.cases.font.make({textStyle: Option.some('subheadline'), weight: Option.some('medium')})]

// While a shared booking is read, a spinner and its count beside the title. It asks nothing, so it never carries a warning; a share that needs a look is a row in the list.
export function shareStatus(screen: TripsScreen) {
	return (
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
			)
	)
}

// The share's own way out: Send Again with Discard when sending again can help, else Dismiss once it has been read.
function shareActions(screen: TripsScreen, scheme: Scheme, share: QueuedShare) {
	function quiet(label: string) {
		return screen.dropShare(
			system
				.Button<never>()
				.key(label)
				.prop('label', label)
				.prop('modifiers', [
					Modifier.cases.buttonStyle.make({style: 'glass'}),
					Modifier.cases.buttonBorderShape.make({shape: 'capsule'}),
					Modifier.cases.controlSize.make({size: 'small'}),
					Modifier.cases.tint.make({tint: iphonePalettes[scheme].ink})
				]),
			'buttonPress',
			share.id
		)
	}
	if (share.state !== 'failed') return quiet('Dismiss')
	return system
		.Stack<never>()
		.prop('spacing', 8)
		.children(
			quiet('Discard'),
			rowAction<never>(system, {disabled: false, label: 'Send Again'}, el =>
				screen.retryShare(el, 'buttonPress', share.id)
			)
		)
}

// Above the trips, each shared booking that didn't simply land: what happened, the whole cause in its colour, and the action that settles it.
export function shareSection(screen: TripsScreen, theme: Theme) {
	const palette = iphonePalettes[theme.scheme]
	return (
		Array.isReadonlyArrayNonEmpty(screen.shares.answered) &&
		section<never>(
			system,
			'shares',
			'Shared to Trips',
			Array.map(screen.shares.answered, share =>
				fact<never>(system, theme, {
					action: shareActions(screen, theme.scheme, share),
					id: `share:${share.id}`,
					mark: LogoTile<never>(system, {
						scheme: theme.scheme,
						state: share.state === 'taken' ? 'warning' : 'error',
						symbol: 'square.and.arrow.down'
					}),
					name: share.title,
					subtitle: share.cause,
					subtitleColor: share.state === 'taken' ? palette.warning : palette.error,
					wrap: true
				})
			)
		)
	)
}
