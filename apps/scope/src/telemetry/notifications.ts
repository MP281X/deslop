import {Array, DateTime, Duration, Option, Order, Record, Tuple, pipe} from 'effect'

import {appTitle} from '@deslop/components/components'
import {countOf, momentOf} from '@deslop/components/format'
import {Tile} from '@deslop/components/wall'
import {Notice, NoticeId} from '@deslop/runtime/server/notifications'

import {appName} from './contract.ts'
import {routeId} from './incidents.ts'
import type {Incident} from './incidents.ts'
import {causeOf} from './shared.ts'

// What a failure that may be over, or is, says in its alert's place.
function over(incident: Incident) {
	if (incident.state === 'solved') return Tuple.make('recovered', 'enough clean runs since')
	return incident.updated
		? Tuple.make('may be fixed', 'a newer release runs')
		: Tuple.make('works again', 'passed since it last failed')
}

// The incident a route stands as: one that fails before one that may be over, and that before one solved, then the latest.
const STANDING = Order.mapInput(Order.Tuple([Order.Boolean, Order.Boolean, DateTime.Order]), (incident: Incident) =>
	Tuple.make(incident.state === 'failing', incident.state === 'unproven', incident.chainEnd)
)

// Each route has one alert, which says what the screen does: active while it fails, and until ten minutes passed without a failure where only an update or a clean run speaks for it; then a passive word in its place, which never opens one. Quiet time alone takes nothing back.
export function scopeNotices(incidents: readonly Incident[], now: DateTime.Utc) {
	return pipe(
		incidents,
		Array.groupBy(incident => routeId(incident)),
		Record.values,
		Array.map(route => {
			const incident = Array.max(route, STANDING)
			const title = appTitle(appName(incident.service))
			const shared = {
				id: NoticeId.make(`failing:${routeId(incident)}`),
				// Every alert opens the tile of its app.
				path: Option.some(Tile.address(appName(incident.service))),
				// It closed on a word that it may be over, so what fails after that is news again.
				reopen: Option.some(Duration.zero),
				thread: 'failures'
			}
			if (incident.state === 'failing' || (incident.open && incident.state !== 'solved')) {
				return Notice.make({
					...shared,
					body: `${countOf(incident.failures, 'run', 'runs')} of ${incident.name} failed since ${momentOf(incident.chainStart, now)}`,
					title: `${title}: ${causeOf({error: incident.error, span: incident.failingSpan})}`
				})
			}
			const [said, why] = over(incident)
			return Notice.make({
				...shared,
				body: `${incident.name} · ${why}`,
				level: 'passive',
				replaces: true,
				title: `${title} ${said}`
			})
		})
	)
}
