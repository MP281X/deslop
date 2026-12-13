import {Schema} from 'effect'

import {Html, HtmlSubscription} from 'effect/ui/html'

import {webPalettes} from '#src/shared/styles.ts'

// Offline, which no Retry answers; a stale read says so in its pane's notice, with Retry.
export const ReadStatus = Html.component({message: Schema.Boolean, model: Schema.Boolean, name: 'ReadStatus'}).make({
	init: () => navigator.onLine,
	subscriptions: () => [HtmlSubscription.onConnectivity((online: boolean) => online)],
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
				font: '500 12px/16px var(--font-sans)',
				letterSpacing: 'normal',
				marginInlineStart: '4px',
				padding: '1px 6px',
				verticalAlign: 'middle'
			})
			.attr('role', 'status')
			.children('Offline')
})
