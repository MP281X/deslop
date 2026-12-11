import {Function, Schema, Stream, String} from 'effect'

import {Subscription} from 'effect/ui'
import {Html} from 'effect/ui/html'

import {webPalettes} from '#src/shared/styles.ts'

export function actionLabel(label: string) {
	// Every app's account menu, `<App> controls`, reads as More.
	if (String.endsWith(label, ' controls')) return 'More'
	if (label === 'Close') return 'Done'
	return label
}

// Offline, which no Retry answers; a stale read says so in its pane's notice, with Retry.
export const ReadStatus = Html.component({message: Schema.Boolean, model: Schema.Boolean, name: 'ReadStatus'}).make({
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
				// Portfolio has no house palette variables, so the badge carries its own colours.
				border: `1px solid light-dark(${webPalettes.light.rule}, ${webPalettes.dark.rule})`,
				color: `light-dark(${webPalettes.light.warning}, ${webPalettes.dark.warning})`,
				display: online ? 'none' : undefined,
				font: '500 12px/16px system-ui, sans-serif',
				letterSpacing: 'normal',
				marginInlineStart: '4px',
				padding: '1px 6px',
				verticalAlign: 'middle'
			})
			.attr('role', 'status')
			.children('Offline')
})
