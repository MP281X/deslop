import {Array, Option, Schema, pipe} from 'effect'

import type {SqlClient} from 'effect/sql'
import {SqlSchema} from 'effect/sql'

import {SERVICE_NAMES} from '@deslop/components/apps'
import {AppName} from '@deslop/runtime/shared/activity'

import {ServiceRun} from './contract.ts'

import {ServiceName, appName} from '#telemetry/contract.ts'
import {finite} from '#telemetry/numbers.ts'
import {effectiveRuntime} from '#telemetry/senders.ts'

export function serviceRuns(sql: SqlClient.SqlClient) {
	return SqlSchema.findAll({
		Request: Schema.OptionFromNullOr(AppName),
		Result: ServiceRun,
		execute: app => {
			const service = sql`resources.service`
			const packageName = sql`CASE WHEN substr(${service}, 1, 8) = '@deslop/' THEN substr(${service}, 9) ELSE ${service} END`
			const canonical = sql`CASE
				WHEN (${packageName}) GLOB '*-server' OR (${packageName}) GLOB '*-client' THEN substr((${packageName}), 1, length((${packageName})) - 7)
				WHEN (${packageName}) GLOB '*-ios' THEN substr((${packageName}), 1, length((${packageName})) - 4)
				ELSE (${packageName}) END`
			const where = Option.match(Option.fromNullOr(app), {
				onNone: () => sql`true`,
				onSome: name =>
					sql`resources.service IN ${sql.in(
						pipe(
							['', '-server', '-client', '-ios'],
							Array.flatMap(suffix => [`${name}${suffix}`, `@deslop/${name}${suffix}`]),
							Array.filter(raw => appName(ServiceName.make(raw)) === name)
						)
					)}`
			})
			return sql`
				WITH recent AS MATERIALIZED (
					SELECT resources.*, ${canonical} AS app,
						${effectiveRuntime(sql, service, sql`resources.runtime`)} AS side,
						(SELECT start FROM spans WHERE resource = resources.id AND ${finite(sql, sql`start`)}
							ORDER BY start DESC LIMIT 1) AS lastSpan,
						(SELECT time FROM logs WHERE resource = resources.id AND ${finite(sql, sql`time`)}
							ORDER BY time DESC LIMIT 1) AS lastLog
					FROM resources WHERE ${where}
				), heard AS MATERIALIZED (
					SELECT *, max(coalesce(lastSpan, lastLog), coalesce(lastLog, lastSpan)) AS lastEvent
					FROM recent WHERE (lastSpan IS NOT NULL OR lastLog IS NOT NULL) AND app IN ${sql.in(SERVICE_NAMES)}
				), ranked AS (
					SELECT *, row_number() OVER (PARTITION BY app, side ORDER BY lastEvent DESC, run DESC, id) AS place
					FROM heard
				)
				SELECT winner.service, winner.side AS runtime, winner.run, winner.version, winner.lastEvent,
					sum((SELECT count(*) FROM spans WHERE resource = sender.id)
						+ (SELECT count(*) FROM logs WHERE resource = sender.id)) AS entries
				FROM ranked AS winner JOIN heard AS sender
					ON sender.app = winner.app AND sender.side = winner.side
					AND sender.run IS winner.run AND sender.version IS winner.version
				WHERE winner.place = 1 GROUP BY winner.id
				ORDER BY winner.app, winner.side
			`
		}
	})
}
