import {Array, Option, Struct} from 'effect'

import {Icon} from '@deslop/components/web'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {list} from '@deslop/components/web/split'

import type {TripsScreen} from '#app'

import {TripsRoute, flightRoute} from '#itinerary/contract.ts'
import type {Itinerary, Leg} from '#itinerary/screen.ts'

function link(h: WebHost, screen: TripsScreen, leg: Pick<Leg, 'id'>) {
	return screen.selection.select(RowLink(h, Option.some(TripsRoute.print(flightRoute(leg.id)))), ROW_OPEN, leg.id)
}

function legRow(h: WebHost, screen: TripsScreen, leg: Leg, options: {readonly active: boolean}) {
	const selected = Option.contains(screen.defaultId, leg.id)
	return link(h, screen, leg)
		.key(leg.id)
		.class('trips-leg')
		.attrs({
			'aria-current': selected ? 'true' : undefined,
			'data-arrived': options.active && leg.arrived ? '' : undefined,
			'data-next': selected && options.active ? '' : undefined
		})
		.children(
			h.span
				.class('trips-times')
				.children(
					h.b.children(leg.departs),
					h.span.class('trips-dash').children(' – '),
					h.span.class('trips-end').children(leg.arrives)
				),
			h.span
				.class('trips-stations')
				.children(
					h.span.children(leg.from),
					h.span.class('trips-dash').children(' → '),
					h.span.class('trips-end').children(leg.to)
				),
			h.span.class('trips-number').children(
				leg.number,
				...Option.toArray(
					Option.map(leg.post, post =>
						h.span
							.class('trips-label')
							.attr('data-tone', leg.changed ? 'warning' : undefined)
							.children(leg.changed && Icon(h, 'exclamationmark.triangle', 14), post)
					)
				),
				options.active && leg.arrived && h.span.class('trips-label').children('Arrived')
			),
			h.span.class('trips-duration').children(leg.duration),
			...Option.toArray(
				Option.map(leg.issue, issue =>
					h.span
						.class('trips-label trips-issue')
						.attr('data-tone', issue.status)
						.children(Icon(h, 'exclamationmark.triangle', 14), issue.text)
				)
			)
		)
}

export function directory(h: WebHost, flights: Itinerary, screen: TripsScreen) {
	return list(h, {
		key: 'home',
		rows: [
			flights.coming === 0 && h.div.class('trips-empty').children('No upcoming trips'),
			...Option.toArray(
				Option.map(flights.next, leg =>
					link(h, screen, leg)
						.class('trips-next')
						.children(
							h.span.class('trips-label').children(`Next ${leg.mode} · in ${leg.wait}`),
							h.strong
								.class('trips-title')
								.children(leg.departs, ...Option.toArray(Option.map(leg.post, post => ` · ${post}`))),
							h.span.children(`${leg.number} to ${leg.to}`)
						)
				)
			),
			...Array.map(flights.sections, part => {
				const active = Array.some(part.legs, Struct.get('ahead'))
				return h.section
					.key(part.key)
					.class('split-section trips-day')
					.children(
						h.h2.children(
							h.span.children(part.title),
							h.span.children(part.route),
							h.span.children(h.span.class('trips-count').children(part.count, ' · '), part.duration)
						),
						Array.flatMap(part.legs, leg => [
							...Option.toArray(
								Option.map(leg.transfer, change =>
									h.div
										.key(`change:${leg.id}`)
										.class('trips-label trips-change')
										.attr('data-tone', change.tight ? 'warning' : undefined)
										.children(change.tight && Icon(h, 'exclamationmark.triangle', 14), change.text)
								)
							),
							legRow(h, screen, leg, {active})
						])
					)
			})
		]
	})
}
