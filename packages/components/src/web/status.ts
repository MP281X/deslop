import {Schema} from 'effect'

import {Html, HtmlSubscription} from 'effect/ui/html'

import {visuallyHidden} from './styles.ts'

import {webPalettes} from '#src/shared/tokens.ts'

// Offline, which no Retry answers; a stale read says so in its pane's notice, with Retry.
export const ReadStatus = Html.component({message: Schema.Boolean, model: Schema.Boolean, name: 'ReadStatus'}).make({
	init: () => navigator.onLine,
	subscriptions: () => [HtmlSubscription.onConnectivity((online: boolean) => online)],
	update: ($, online) => $.set(online),
	view: (h, online) =>
		h.span
			.style({
				alignSelf: 'center',
				// Portfolio has no house palette variables, so the badge carries its own colours.
				border: `1px solid light-dark(${webPalettes.light.hairline}, ${webPalettes.dark.hairline})`,
				color: `light-dark(${webPalettes.light.warning}, ${webPalettes.dark.warning})`,
				font: '500 12px/16px var(--font-sans)',
				letterSpacing: 'normal',
				marginInlineStart: '4px',
				padding: '0 4px',
				verticalAlign: 'middle',
				// The live region stays in the accessibility tree so going offline is announced.
				...(online && {...visuallyHidden, border: 'none', padding: '0'})
			})
			.attr('role', 'status')
			.children(online ? undefined : 'Offline')
})
