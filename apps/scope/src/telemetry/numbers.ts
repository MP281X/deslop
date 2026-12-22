import type {SqlClient, Statement} from 'effect/sql'

// Whether a stored number is one: SQLite keeps one too large as an infinity, which no sum, order or answer holds. An absent one is no fault.
export function finite(sql: SqlClient.SqlClient, number: Statement.Fragment) {
	return sql`abs(coalesce(${number}, 0)) < 9e999`
}

// Whether stored text is a list of such numbers, each read as a real one, since abs() fails on the least integer.
function finiteList(sql: SqlClient.SqlClient, text: Statement.Fragment) {
	return sql`(${text} = '[]' OR CASE WHEN json_valid(${text}) AND json_type(${text}) = 'array' THEN NOT EXISTS (
		SELECT 1 FROM json_each(${text}) AS item WHERE item.type NOT IN ('integer', 'real') OR NOT ${finite(sql, sql`CAST(item.value AS REAL)`)}
	) ELSE 0 END)`
}

// Whether a metric's point can be read. The reads and the slots' journal agree on it, since a running total counts from the last point that can. SQLite keeps what is no number at all as an absent one, so a point needs its value or its count.
export function readablePoint(sql: SqlClient.SqlClient) {
	return sql.and([
		sql`coalesce(point.value, point.count) IS NOT NULL`,
		finite(sql, sql`point.time`),
		finite(sql, sql`point.value`),
		finite(sql, sql`point.count`),
		finite(sql, sql`point.sum`),
		finite(sql, sql`point.min`),
		finite(sql, sql`point.max`),
		finiteList(sql, sql`point.bounds`),
		finiteList(sql, sql`point.buckets`)
	])
}
