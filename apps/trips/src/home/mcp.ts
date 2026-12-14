import {Array, Option, String, Struct} from 'effect'

import type {WebHost} from '@deslop/components/web/page'

import type {Itinerary} from '#itinerary/screen.ts'

// The page keeps the whole journey's name but lists only departures still ahead.
export function itineraryView(h: WebHost, board: Itinerary) {
	const sections = Array.flatMap(board.sections, day => {
		const departures = Array.filter(day.legs, Struct.get('ahead'))
		if (Array.isArrayEmpty(departures)) return []
		const next = Option.filter(board.next, leg => Array.some(departures, item => item.id === leg.id))
		return [
			h.section
				.key(day.key)
				.class('trips-reply')
				.children(
					h.h2.children(
						h.span.children(h.b.children(day.title), ' · ', day.route),
						...Option.toArray(Option.map(next, leg => h.span.children('Next in ', leg.wait)))
					),
					Array.map(departures, leg =>
						h.div
							.key(leg.id)
							.class('trips-service')
							.children(
								h.span.children(h.b.children(leg.departs), h.span.children(' – ', leg.arrives)),
								h.span.children(leg.from, h.span.children(' → '), leg.to),
								h.span.children(
									leg.number,
									...Option.toArray(Option.map(leg.post, post => ` · ${String.uncapitalize(post)}`))
								),
								...Option.toArray(
									Option.map(leg.issue, issue => h.span.attr('data-tone', issue.status).children('⚠ ', issue.text))
								)
							)
					)
				)
		]
	})
	return Array.isArrayEmpty(sections) ? h.div.class('trips-reply').children('No upcoming trips') : sections
}
