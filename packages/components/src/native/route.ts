import {Array, Function, Option} from 'effect'

import {packageView} from './swift-ui.ts'

import {routeLabel, routeShares} from '#src/shared/route.ts'
import type {Route} from '#src/shared/route.ts'
import {iphonePalettes} from '#src/shared/tokens.ts'
import type {Scheme} from '#src/shared/tokens.ts'

type RouteStopEncoded = {readonly alert: boolean; readonly name: string; readonly note: string; readonly time: string}

const strip = packageView<{
	readonly label: string
	readonly stops: readonly RouteStopEncoded[]
	readonly warning: string
	readonly weights: readonly number[]
}>('RouteStripView', {})

// A journey drawn to scale, as the web's `RouteStrip` draws it: a line per ride as long as the ride, the stations over it, their times under it, and a change that needs attention in the warning ink.
export function routeStrip<M>(scheme: Scheme, route: Route, key: string) {
	return strip<M>()
		.key(key)
		.prop('label', routeLabel(route))
		.prop(
			'stops',
			Array.map(route.stops, stop => ({
				alert: stop.alert,
				name: stop.name,
				note: Option.getOrElse(stop.note, Function.constant('')),
				time: stop.time
			}))
		)
		.prop('warning', iphonePalettes[scheme].warning)
		.prop('weights', routeShares(route))
}
