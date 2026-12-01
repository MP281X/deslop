import {Subscription} from '@effect/ui'
import {Html} from '@effect/ui/html'

import {Boolean, Function, Schema, Stream} from 'effect'

import {palettes} from '#src/shared/styles.ts'

export function actionLabel(label: string) {
	if (label === 'Queue options' || label === 'People options' || label === 'Deploy controls') return 'More'
	if (label === 'Dismiss' || label === 'Close') return 'Done'
	return label
}

export const ReadStatus = Html.component({
	message: Schema.Boolean,
	model: Schema.Boolean,
	name: 'ReadStatus',
	props: Schema.Struct({stale: Schema.Boolean})
}).make({
	init: () => navigator.onLine,
	subscriptions: () => [
		Subscription.make('online', Stream.map(Stream.fromEventListener(window, 'online'), Function.constTrue)),
		Subscription.make('offline', Stream.map(Stream.fromEventListener(window, 'offline'), Function.constFalse))
	],
	update: ($, online) => $.set(online),
	view: (h, online) =>
		h.span
			.class('design-read-status')
			.style({
				alignSelf: 'center',
				border: `1px solid light-dark(${palettes.light.rule}, ${palettes.dark.rule})`,
				color: `light-dark(${palettes.light.warning}, ${palettes.dark.warning})`,
				display: online && !h.props.stale && 'none',
				font: '500 12px/16px system-ui, sans-serif',
				letterSpacing: 'normal',
				marginInlineStart: '4px',
				padding: '1px 6px',
				verticalAlign: 'middle'
			})
			.attr('role', 'status')
			.children(
				Boolean.match(online, {
					onFalse: Function.constant('Offline'),
					onTrue: () =>
						Boolean.match(h.props.stale, {onFalse: Function.constant(''), onTrue: Function.constant('Stale')})
				})
			)
})
