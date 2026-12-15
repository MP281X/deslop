import {Array, Clock, Effect, Function, Schema, Stream, Struct} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {Notice, layerNotifications} from '@deslop/runtime/server/notifications'

// Only completed, identified operations. Three consecutive slow minutes or repeated failures across distinct minutes.
export const incidentSignals = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient
	const end = Math.floor((yield* Clock.currentTimeMillis) / 60_000) * 60_000
	const incidents = yield* SqlSchema.findAll({
		Request: Schema.Void,
		Result: Schema.Struct({failures: Schema.BooleanFromBit, slow: Schema.BooleanFromBit}),
		execute: () => sql`WITH minutes AS (
				SELECT r.service, r.runtime, t.name, CAST(t.start / 60000 AS INTEGER) AS minute,
					count(*) AS runs, sum(t.broken IS NOT NULL AND coalesce(f.identified, 0)) AS failed,
					sum(s.duration >= 2000) AS slowCount
				FROM traces t INDEXED BY traces_by_start JOIN resources r ON r.id = t.resource
				JOIN spans s ON s.trace = t.id AND s.span = t.root
				LEFT JOIN spans f ON f.trace = t.id AND f.span = t.broken
				WHERE NOT t.waits AND t.rooted AND s.identified AND s.duration IS NOT NULL
				AND t.start >= ${end - 180_000} AND t.start < ${end} AND t.name NOT LIKE '% (no route)'
				GROUP BY r.service, r.runtime, t.name, minute
			)
			SELECT sum(failed) >= 3 AND sum(failed > 0) >= 2 AS failures,
				sum(runs >= 3 AND 2 * slowCount >= runs) = 3 AS slow
			FROM minutes GROUP BY service, runtime, name HAVING failures OR slow`
	})()
	return {failures: Array.some(incidents, Struct.get('failures')), slow: Array.some(incidents, Struct.get('slow'))}
})

export const scopeNotifications = layerNotifications({
	app: 'scope',
	cooldown: '30 minutes',
	eligible: Function.constTrue,
	events: Stream.tick('1 minute'),
	read: () =>
		Effect.map(incidentSignals, signals => {
			if (!signals.failures && !signals.slow) return []
			const keys = [...(signals.failures ? ['failures'] : []), ...(signals.slow ? ['slow'] : [])]
			const title = signals.failures ? 'Repeated failures' : 'Sustained high latency'
			return [Notice.make({audience: 'members', body: 'Review recent operations.', keys, title})]
		})
})
