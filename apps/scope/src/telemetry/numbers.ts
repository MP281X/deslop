import type {SqlClient, Statement} from 'effect/sql'

// Whether a stored number is one: SQLite keeps one too large as an infinity, which no sum, order or answer holds. An absent one is no fault.
export function finite(sql: SqlClient.SqlClient, number: Statement.Fragment) {
	return sql`abs(coalesce(${number}, 0)) < 9e999`
}
