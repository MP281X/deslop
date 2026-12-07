import {Array, Function, Option} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import type {Press} from '@deslop/components/model'

import type {TripsScreen} from '#app'

import {travelOptions} from '#flights/shared.ts'
import {travelCaption} from '#itinerary/screen.ts'
import type {TravelQuestion} from '#itinerary/screen.ts'

export type WebHost = Html.H<never>

// What is asked of him over the legs: a titled modal, closed by Escape or a click beside it, with its answers at the foot.
export type Ask = {
	readonly actions: View.Input<never>
	readonly body: View.Input<never>
	readonly dismiss: Press
	readonly label: string
	readonly open: boolean
	// While a write runs, the sheet stays open and nothing closes it.
	readonly pending: boolean
}

// A closed sheet stays drawn, so closing can ease out as opening rose in.
export function ask(h: WebHost, options: Ask) {
	const dialog = h.dialog
		.modal(options.open)
		.attr('closedby', options.pending ? 'none' : 'any')
		.on('cancel', Function.constUndefined, {preventDefault: 'always'})
	return (options.pending ? dialog : options.dismiss(dialog, 'cancel'))
		.class('trips-ask')
		.attr('aria-label', options.label)
		.children(
			h.div.children(
				h.h2.children(options.label),
				options.body,
				h.div.class('trips-ask-actions').children(options.actions)
			)
		)
}

// The sheet that asks how long the way to an airport takes: the times as one choice, the saved one marked, and the airport named.
export function timeSheet(host: WebHost, screen: TripsScreen, question: TravelQuestion) {
	return {
		actions: [],
		body: [
			host.label.class('trips-ask-field').children(
				`Time to ${question.place}`,
				screen
					.chooseTime(host.select, 'change')
					.disabled(screen.pending)
					.value(Option.match(question.minutes, {onNone: Function.constant(''), onSome: minutes => `${minutes}`}))
					.children(
						...(Option.isNone(question.minutes)
							? [host.option.key('none').attrs({disabled: '', hidden: '', value: ''}).children('Choose a time')]
							: []),
						Array.map(travelOptions(question.minutes), option =>
							host.option.key(`${option.minutes}`).attr('value', `${option.minutes}`).children(option.label)
						)
					)
			),
			host.p.class('trips-ask-caption').children(travelCaption(question))
		],
		dismiss: screen.dismiss,
		label: question.place,
		open: true,
		pending: false
	} satisfies Ask
}
