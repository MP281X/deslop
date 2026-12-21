import './system.css'

import {Array, Function, Number, Option, String} from 'effect'

import {Mount} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Icon} from './icon.ts'
import {observeByFrame, watch} from './layout.ts'

import {fitRouteLabels, routeLabel, routePlaces} from '#src/shared/route.ts'
import type {Route} from '#src/shared/route.ts'

// Lays each stop's labels out as the strip stands now, as the iPhone's strip does: on its dot, nudged apart from its neighbours, or hidden for a middle stop with no room, so no two labels ever overlap. It lays them out again whenever the strip's width or its labels change.
const FitRoute = Mount.makeStream('DeslopFitRoute', {args: {}}, (node: unknown) =>
	watch<never>(() => {
		if (!(node instanceof HTMLElement)) throw new TypeError('The route strip needs an HTML element')
		function fit() {
			if (!(node instanceof HTMLElement)) return
			const stops = Array.fromIterable(node.querySelectorAll<HTMLElement>(':scope > [data-stop]'))
			// Measured whole, as wide as their words, before any end is cut short again.
			Array.forEach(stops, stop => {
				stop.style.removeProperty('--span')
			})
			const spots = fitRouteLabels(
				Array.map(stops, stop => ({
					alert: stop.hasAttribute('data-alert'),
					place: Option.getOrElse(Number.parse(stop.dataset['stop'] ?? ''), Function.constant(0)),
					width: stop.getBoundingClientRect().width
				})),
				node.clientWidth
			)
			Array.forEach(stops, (stop, index) => {
				const spot = Option.flatten(Array.get(spots, index))
				stop.toggleAttribute('data-hidden', Option.isNone(spot))
				stop.toggleAttribute('data-fitted', true)
				stop.style.setProperty(
					'--start',
					Option.match(spot, {onNone: Function.constant('0'), onSome: found => `${found.start}px`})
				)
				stop.style.setProperty(
					'--span',
					Option.match(spot, {onNone: Function.constant(''), onSome: found => `${found.width}px`})
				)
			})
		}
		// At once, so the strip's first frame already stands laid out.
		fit()
		const resize = new ResizeObserver(fit)
		resize.observe(node)
		const changes = observeByFrame(fit)
		changes.observe(node, {
			attributeFilter: ['data-alert', 'data-stop'],
			characterData: true,
			childList: true,
			subtree: true
		})
		// A font that lands after the first frame changes every label's width.
		const fonts = node.ownerDocument.fonts
		fonts.addEventListener('loadingdone', fit)
		return () => {
			resize.disconnect()
			changes.disconnect()
			fonts.removeEventListener('loadingdone', fit)
		}
	})
)

// A journey drawn to scale, as the iPhone's `routeStrip` draws it: a line per ride as long as the ride, a dot per stop, the stations over it, their times under it, and a change that needs attention in the warning ink.
export function RouteStrip<M>(h: Html.H<M>, route: Route) {
	const places = routePlaces(route)
	const last = Number.decrement(route.stops.length)
	return h.div
		.class('ui-route')
		.attrs({'aria-label': routeLabel(route), role: 'img'})
		.onMount(FitRoute({}))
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
						'data-edge': index === 0 ? 'start' : end,
						// Where its dot sits, which the strip lays its labels out from.
						'data-stop': String.String(places[index] ?? 0)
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
