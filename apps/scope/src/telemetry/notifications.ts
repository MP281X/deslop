import {Array, DateTime, Duration, Option, Tuple, pipe} from 'effect'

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

// Each route has one alert, of its latest incident: active until something says it may be over and ten minutes passed without one, so what fails again meanwhile is still the same alert, then for a day a passive word in its place. Quiet time alone takes nothing back.
export function scopeNotices(incidents: readonly Incident[], now: DateTime.Utc) {
	const day = DateTime.subtract(now, {days: 1})
	return pipe(
		incidents,
		Array.filter(
			incident =>
				incident.newest && (incident.state === 'failing' || DateTime.isGreaterThanOrEqualTo(incident.chainEnd, day))
		),
		Array.map(incident => {
			const title = appTitle(appName(incident.service))
			const shared = {
				id: NoticeId.make(`failing:${routeId(incident)}`),
				// Every alert opens the tile of its app.
				path: Option.some(Tile.address(appName(incident.service))),
				// It closed on a word that it may be over, so what fails after that is news again.
				reopen: Option.some(Duration.zero),
				// One already quiet or solved only takes the place of its own alert.
				replaces: !incident.open || incident.state === 'solved',
				thread: 'failures'
			}
			if (incident.open || incident.state === 'failing') {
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
