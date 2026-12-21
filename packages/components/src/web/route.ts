import './system.css'

import {Array, Number, Option, String} from 'effect'

import type {Html} from 'effect/ui/html'

import {Icon} from './icon.ts'

import {routeLabel, routePlaces} from '#src/shared/route.ts'
import type {Route} from '#src/shared/route.ts'

// A journey drawn to scale, as the iPhone's `routeStrip` draws it: a line per ride as long as the ride, a dot per stop, the stations over it, their times under it, and a change that needs attention in the warning ink.
export function RouteStrip<M>(h: Html.H<M>, route: Route) {
	const places = routePlaces(route)
	const last = Number.decrement(route.stops.length)
	return h.div
		.class('ui-route')
		.attrs({'aria-label': routeLabel(route), role: 'img'})
		.children(
			h.div.class('ui-route-line').children(
				Array.map(route.stops, (stop, index) =>
					h.i
						.key(`dot:${index}`)
						.attrs({
							'data-alert': stop.alert ? '' : undefined,
							'data-end': index === 0 || index === last ? '' : undefined
						})
						.style({'--at': String.String(places[index] ?? 0)})
				)
			),
			...Array.map(route.stops, (stop, index) => {
				const end = index === last ? 'end' : undefined
				return h.div
					.key(`stop:${index}`)
					.class('ui-route-stop')
					.attrs({
						'aria-hidden': 'true',
						'data-alert': stop.alert ? '' : undefined,
						'data-edge': index === 0 ? 'start' : end
					})
					.style({'--at': String.String(places[index] ?? 0)})
					.children(
						h.strong.children(stop.name),
						h.span.class('ui-route-time').children(stop.time),
						...Option.toArray(
							Option.map(stop.note, note =>
								h.span.class('ui-route-note').children(stop.alert && Icon(h, 'exclamationmark.triangle', 14), note)
							)
						)
					)
			})
		)
}
