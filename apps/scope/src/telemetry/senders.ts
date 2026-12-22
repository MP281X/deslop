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
