import type {SqlClient, Statement} from 'effect/sql'

// The app a stored or arriving service name is of, without its scope and side, as `appName` reads it.
export function appOf(sql: SqlClient.SqlClient, service: Statement.Fragment) {
	const bare = sql`CASE WHEN substr(${service}, 1, 8) = '@deslop/' THEN substr(${service}, 9) ELSE ${service} END`
	return sql`CASE
		WHEN (${bare}) GLOB '*-server' OR (${bare}) GLOB '*-client' THEN substr((${bare}), 1, length((${bare})) - 7)
		WHEN (${bare}) GLOB '*-ios' THEN substr((${bare}), 1, length((${bare})) - 4)
		ELSE (${bare}) END`
}

// The stored sender an arriving row names; an absent release matches only another absence. Said as its index says it, or every release an app ever ran is read for every span that arrives.
export function arrivingSender(sql: SqlClient.SqlClient) {
	return sql`
		resources.service = arriving.value ->> 'service' AND resources.runtime = arriving.value ->> 'runtime'
		AND ifnull(resources.run, 0) = 0 AND ifnull(resources.version, '') = ifnull(arriving.value ->> 'version', '')
	`
}

// Published versions are 0.1.<build>. Some senders give just the build.
export function buildOf(sql: SqlClient.SqlClient, version: Statement.Fragment) {
	return sql`CAST(iif(${version} LIKE '0.1.%', substr(${version}, 5), ${version}) AS INTEGER)`
}
