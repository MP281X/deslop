import type {Effect} from 'effect'
import {Array, Layer} from 'effect'

import {Migrator} from 'effect/sql'
import type {SqlClient} from 'effect/sql'

import {round} from '#server/rounds.ts'

// The tables a service or a library owns, made and changed at start in one transaction; one statement per `sql` call, since SQLite runs only the first statement of a string. A start that finds them as they should be is not recorded.
export function layerMigrations(
	table: string,
	migrations: Record<string, Effect.Effect<void, unknown, SqlClient.SqlClient>>
) {
	return Layer.effectDiscard(
		round(
			'Store.migrate',
			{attributes: {table}, changed: Array.isReadonlyArrayNonEmpty},
			// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- the one migrator every other goes through
			Migrator.make({})({loader: Migrator.fromRecord(migrations), table})
		)
	)
}
