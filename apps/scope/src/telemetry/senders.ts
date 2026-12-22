import {Array} from 'effect'

import type {SqlClient, Statement} from 'effect/sql'

import {Runtime} from '@deslop/runtime/shared/activity'

const KNOWN = Array.filter(Runtime.literals, runtime => runtime !== 'unknown')

// A stored runtime we know wins; any other sender falls back to its raw service suffix.
export function effectiveRuntime(sql: SqlClient.SqlClient, service: Statement.Fragment, runtime: Statement.Fragment) {
	return sql`CASE
		WHEN ${runtime} IN ${sql.in(KNOWN)} THEN ${runtime}
		WHEN ${service} GLOB '*-server' THEN 'server'
		WHEN ${service} GLOB '*-client' THEN 'web'
		WHEN ${service} GLOB '*-ios' THEN 'mobile'
		ELSE 'unknown'
	END`
}

// The app a stored or arriving service name is of, without its scope and side, as `appName` reads it.
export function appOf(sql: SqlClient.SqlClient, service: Statement.Fragment) {
	const bare = sql`CASE WHEN substr(${service}, 1, 8) = '@deslop/' THEN substr(${service}, 9) ELSE ${service} END`
	return sql`CASE
		WHEN (${bare}) GLOB '*-server' OR (${bare}) GLOB '*-client' THEN substr((${bare}), 1, length((${bare})) - 7)
		WHEN (${bare}) GLOB '*-ios' THEN substr((${bare}), 1, length((${bare})) - 4)
		ELSE (${bare}) END`
}

// The stored sender an arriving row names; an absent run or release matches only another absence.
export function arrivingSender(sql: SqlClient.SqlClient) {
	return sql`
		resources.service = arriving.value ->> 'service' AND resources.runtime = arriving.value ->> 'runtime'
		AND resources.run IS arriving.value ->> 'run' AND resources.version IS arriving.value ->> 'version'
	`
}
