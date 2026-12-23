import {assert, it} from '@effect/vitest'

import {Array} from 'effect'

import {migrationFindings} from './migrations.ts'

const BASELINE = "\t'0002_baseline': Effect.gen(function* () {\n\t\tyield* sql`CREATE TABLE notes (id TEXT)`\n\t}),\n"
const RENAMED = "\t'0002_baseline': Effect.gen(function* () {\n\t\tyield* sql`CREATE TABLE notes (key TEXT)`\n\t}),\n"
const ADDED = "\t'0003_title': add(sql => sql`ALTER TABLE notes ADD title TEXT`)\n"

function record(...entries: readonly string[]) {
	return `const migrations = migrate({\n${Array.join(entries, '')}})\n`
}

it('keeps a released migration as it ran, and lets a new one or a later baseline follow', () => {
	const released = record(BASELINE)
	assert.lengthOf(migrationFindings('migrations.ts', released, record(RENAMED)), 1)
	assert.lengthOf(migrationFindings('migrations.ts', released, record(RENAMED, ADDED)), 1)
	assert.deepStrictEqual(migrationFindings('migrations.ts', released, record(BASELINE, ADDED)), [])
	assert.deepStrictEqual(
		migrationFindings(
			'migrations.ts',
			record(BASELINE, ADDED),
			record("\t'0003_baseline': add(sql => sql`CREATE TABLE notes (key TEXT, title TEXT)`)\n")
		),
		[]
	)
	assert.deepStrictEqual(migrationFindings('migrations.ts', '', released), [])
})
