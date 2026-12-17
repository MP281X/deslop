import {Array, Option} from 'effect'

import {STATUS} from '@deslop/components/format'
import {Modifier} from '@deslop/components/native/modifiers'
import {fact, rowAction, section, stateMark} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {iphonePalettes} from '@deslop/components/tokens'

import type {TripsScreen} from '#app'

import {sendingLabel} from './screen.ts'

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
					.prop('text', sendingLabel(screen.shares.sending))
					.prop('modifiers', [...LINE, Modifier.cases.contentTransition.make({transitionType: 'numericText'})])
			)
	)
}

// The share's own way out: Send again with Discard when sending again can help, else Dismiss once it has been read.
function shareActions(screen: TripsScreen, share: QueuedShare) {
	const drop = rowAction<never>(
		system,
		{disabled: false, label: share.state === 'failed' ? 'Discard' : 'Dismiss', secondary: true, symbol: 'xmark'},
		el => screen.dropShare(el, 'buttonPress', share.id)
	)
	if (share.state !== 'failed') return drop
	return system
		.Stack<never>()
		.prop('spacing', 8)
		.children(
			drop,
			rowAction<never>(system, {disabled: false, label: 'Send again', symbol: 'arrow.clockwise'}, el =>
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
			Array.map(screen.shares.answered, share => {
				const state = share.state === 'taken' ? 'warning' : 'error'
				return fact<never>(system, theme, {
					action: shareActions(screen, share),
					id: `share:${share.id}`,
					mark: stateMark<never>(system, theme.scheme, state, share.state === 'taken' ? 'Needs a look' : STATUS.failed),
					name: share.title,
					subtitle: share.cause,
					subtitleColor: palette[state],
					wrap: true
				})
			})
		)
	)
}
