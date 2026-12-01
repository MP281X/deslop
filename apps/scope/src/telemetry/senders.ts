import type {SqlClient, Statement} from 'effect/sql'

// The stored runtime wins; only an unknown sender falls back to its raw service suffix.
export function effectiveRuntime(sql: SqlClient.SqlClient, service: Statement.Fragment, runtime: Statement.Fragment) {
	return sql`CASE
		WHEN ${runtime} != 'unknown' THEN ${runtime}
		WHEN ${service} GLOB '*-server' THEN 'server'
		WHEN ${service} GLOB '*-client' THEN 'web'
		WHEN ${service} GLOB '*-ios' THEN 'mobile'
		ELSE 'unknown'
	END`
}
