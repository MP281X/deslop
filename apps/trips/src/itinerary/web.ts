import {Array, Function, Option} from 'effect'

import type {Html} from 'effect/ui/html'

import type {Sheet} from '@deslop/components/web/split'

import type {TripsScreen} from '#app'

import {travelOptions} from '#flights/shared.ts'
import {travelCaption} from '#itinerary/screen.ts'
import type {TravelQuestion} from '#itinerary/screen.ts'

export type WebHost = Html.H<never>

// The sheet that asks how long the way to an airport takes: the times as one choice, the saved one marked, and the airport named.
export function timeSheet(host: WebHost, screen: TripsScreen, question: TravelQuestion) {
	return {
		actions: [],
		body: [
			host.label.class('split-field').children(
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
			host.p.class('split-caption').children(travelCaption(question))
		],
		dismiss: screen.dismiss,
		dismissible: true,
		label: question.place,
		open: true
	} satisfies Sheet<never>
}
