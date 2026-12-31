import {Array, DateTime, Option, pipe} from 'effect'

import {appTitle} from '@deslop/components/components'
import {countFormat, countOf, spanOf} from '@deslop/components/format'
import {Tile} from '@deslop/components/wall'
import {Notice, NoticeId} from '@deslop/runtime/server/notifications'

import {appName} from './contract.ts'
import {RULES} from './incidents.ts'
import type {Incident} from './incidents.ts'
import {causeOf} from './shared.ts'

// Each route's latest incident is one alert under its own id, from its first failure: active while failures keep coming, then for a day a passive recovery in its place once ten minutes pass without one.
export function scopeNotices(incidents: readonly Incident[], now: DateTime.Utc) {
	const day = DateTime.subtract(now, {days: 1})
	return pipe(
		incidents,
		Array.filter(incident => incident.newest && DateTime.isGreaterThanOrEqualTo(incident.chainEnd, day)),
		Array.map(incident => {
			const title = appTitle(appName(incident.service))
			const shared = {
				id: NoticeId.make(`failing:${incident.service}:${incident.runtime}:${incident.name}:${incident.chainId}`),
				// Every alert opens the tile of its app.
				path: Option.some(Tile.address(appName(incident.service))),
				thread: 'failures'
			}
			return incident.open
				? Notice.make({
						...shared,
						body: `${countFormat.format(incident.hourFailures)} of ${countOf(incident.hourRuns, 'run', 'runs')} of ${incident.name} failed this hour`,
						title: `${title}: ${causeOf({error: incident.error, span: incident.failingSpan})}`
					})
				: Notice.make({
						...shared,
						body: `${incident.name} · no failures for ${spanOf(RULES.quiet)}`,
						level: 'passive',
						replaces: true,
						title: `${title} recovered`
					})
		})
	)
}
