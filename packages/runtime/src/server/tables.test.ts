import {NodeServices} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	Deferred,
	Effect,
	FileSystem,
	Function,
	Layer,
	Option,
	Order,
	Predicate,
	Queue,
	Record,
	Schema,
	SchemaAST,
	String,
	Struct,
	pipe
} from 'effect'

import {Reactivity} from 'effect/reactivity'
import type {Migrator, SqlError} from 'effect/sql'
// oxlint-disable-next-line @deslop/lint/test-boundaries -- this test reads every app's tables, which no service answer shows.
import {SqlClient, SqlSchema} from 'effect/sql'

import {layerDataStore} from './store.ts'

import {Device} from '#shared/apns.ts'

// What no release reads any more, kept only so that Gateway's release before one person can be put back.
const UNREAD = ['ai_calls.keyId', 'ai_keys.addedAt', 'revoked_keys.addedAt', 'session_requests']

type Model = Schema.Top & {readonly table: string}

// A service's migrations need only the app's SqlClient.
type Migrations = Layer.Layer<never, Migrator.MigrationError | SqlError.SqlError, SqlClient.SqlClient>

// Every service whose class carries its `migrations`, and every model that names its `table`, by app: one app is one database.
// oxlint-disable-next-line @deslop/lint/test-boundaries -- this test finds every app's server, whose migrations it runs.
const servers = import.meta.glob(['../../../../apps/*/src/server/main.ts', '../../../../apps/*/src/server.ts'])
// oxlint-disable-next-line @deslop/lint/test-boundaries -- this test finds every app's services, which carry their migrations.
const services = import.meta.glob<Record<string, unknown>>(
	['../../../../apps/*/src/server/*/service.ts', '../../../../apps/*/src/*/server.ts'],
	{eager: true}
)
// oxlint-disable-next-line @deslop/lint/test-boundaries -- this test finds every app's models, which name their tables.
const schemas = import.meta.glob<Record<string, unknown>>(
	[
		'../../../../apps/*/src/contracts.ts',
		'../../../../apps/*/src/server/*/schema.ts',
		'../../../../apps/*/src/*/contract.ts',
		'../../../../apps/*/src/*/saved.ts'
	],
	{eager: true}
)

function appOf(file: string) {
	return Option.getOrThrow(pipe(file, String.split('/'), Array.get(5)))
}

function exportsOf(modules: Record<string, Record<string, unknown>>, app: string) {
	return pipe(
		Record.toEntries(modules),
		Array.filter(entry => appOf(entry[0]) === app),
		Array.flatMap(entry => Record.values(entry[1]))
	)
}

const apps = Array.map(Record.keys(servers), file => {
	const app = appOf(file)
	return {
		app,
		migrations: pipe(
			exportsOf(services, app),
			Array.filter(value => Predicate.hasProperty(value, 'migrations')),
			Array.map(Struct.get('migrations')),
			Array.filter((value): value is Migrations => Layer.isLayer(value))
		),
		models: Array.filter(
			exportsOf(schemas, app),
			(value): value is Model =>
				Schema.isSchema(value) && Predicate.hasProperty(value, 'table') && Predicate.isString(value.table)
		)
	}
})

// The type and nullability a field's encoded side needs in a STRICT table; only a field that encodes to null is nullable.
function columnOf(ast: SchemaAST.AST): {readonly nullable: boolean; readonly types: readonly string[]} {
	if (SchemaAST.isUnion(ast)) {
		const members = Array.map(ast.types, columnOf)
		return {
			nullable: Array.some(members, Struct.get('nullable')),
			types: Array.dedupe(Array.flatMap(members, Struct.get('types')))
		}
	}
	if (SchemaAST.isNull(ast)) return {nullable: true, types: []}
	if (
		SchemaAST.isDeclaration(ast) &&
		SchemaAST.resolveAt<{readonly id: string}>('representation')(ast)?.id === 'effect/schema/Uint8Array'
	) {
		return {nullable: false, types: ['BLOB']}
	}
	if (SchemaAST.isString(ast) || SchemaAST.isTemplateLiteral(ast)) return {nullable: false, types: ['TEXT']}
	if (SchemaAST.isLiteral(ast)) {
		return {nullable: false, types: [Predicate.isString(ast.literal) ? 'TEXT' : 'INTEGER']}
	}
	if (SchemaAST.isNumber(ast)) {
		return {
			nullable: false,
			types: [
				Array.some(
					ast.checks ?? Array.empty<SchemaAST.Check<unknown>>(),
					(check: SchemaAST.Check<unknown>) => check.annotations?.representation?.id === 'effect/schema/isInt'
				)
					? 'INTEGER'
					: 'REAL'
			]
		}
	}
	return {nullable: false, types: [`unknown ${ast._tag}`]}
}

// Every service of the app migrates one database; then each table is compared with its model through SQLite's own description. A full-text index is a virtual table over shadow tables, which SQLite owns.
const checked = Effect.fnUntraced(function* (migrations: readonly Migrations[], owned: readonly Model[]) {
	const sql = yield* SqlClient.SqlClient
	yield* Effect.forEach(migrations, Layer.build, {concurrency: 1, discard: true})

	const tables = yield* SqlSchema.findAll({
		Request: Schema.Void,
		Result: Schema.Struct({name: Schema.String}),
		execute: () => sql`
			SELECT name FROM pragma_table_list
			WHERE schema = 'main' AND type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '%_migrations'
				AND name NOT IN ${sql.in(UNREAD)}
			ORDER BY name
		`
	})()
	const tableColumns = SqlSchema.findAll({
		Request: Schema.String,
		Result: Schema.Struct({name: Schema.String, notnull: Schema.BooleanFromBit, type: Schema.String}),
		execute: table => sql`SELECT name, type, "notnull" FROM pragma_table_xinfo(${table})
			WHERE ${table} || '.' || name NOT IN ${sql.in(UNREAD)} ORDER BY name`
	})
	// The runtime's shared Device model describes the table of every app whose push migration creates one, unless the app models it itself.
	const models =
		Array.some(tables, table => table.name === Device.table) &&
		!Array.some(owned, model => model.table === Device.table)
			? [...owned, Device]
			: owned
	assert.deepStrictEqual(
		Array.map(tables, Struct.get('name')),
		pipe(models, Array.map(Struct.get('table')), Array.sort(Order.String)),
		'one model per table'
	)
	yield* Effect.forEach(
		models,
		Effect.fnUntraced(function* (model) {
			const actual = yield* tableColumns(model.table)

			const encoded = SchemaAST.toEncoded(model.ast)
			if (!SchemaAST.isObjects(encoded)) return assert.fail(`${model.table} encodes to an object`)
			assert.deepStrictEqual(
				actual,
				pipe(
					encoded.propertySignatures,
					// A key the row may leave out, such as a kind's tag that decoding fills in, is no column.
					Array.filter(property => !SchemaAST.isOptional(property.type)),
					Array.map(property => {
						const column = columnOf(property.type)
						return {name: property.name.toString(), notnull: !column.nullable, type: Array.join(column.types, '|')}
					}),
					Array.sortWith(Struct.get('name'), Order.String)
				),
				model.table
			)
		}),
		{concurrency: 1, discard: true}
	)
})

it.effect.each(apps)('$app: every table has one model, and every model matches its table', app =>
	Effect.scoped(
		Effect.gen(function* () {
			yield* Effect.provideContext(
				checked(app.migrations, app.models),
				yield* Layer.build(SqliteClient.layer({filename: ':memory:'}))
			)
		})
	)
)

it.layer(
	Layer.provide(
		Layer.unwrap(
			Effect.gen(function* () {
				return layerDataStore(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped())
			})
		),
		NodeServices.layer
	)
)(test =>
	test.effect(
		'watchers on the data store see a committed nested write, not a rolled back one',
		Effect.fnUntraced(function* () {
			const sql = yield* SqlClient.SqlClient
			const reactivity = yield* Reactivity.Reactivity
			const keys = ['store-test']
			yield* sql`CREATE TABLE writes (value INTEGER NOT NULL) STRICT`
			const count = SqlSchema.findOne({
				Request: Schema.Void,
				Result: Schema.Struct({total: Schema.Int}),
				execute: () => sql`SELECT count(*) AS total FROM writes`
			})
			const results = yield* sql.reactiveMailbox(keys, count())
			assert.deepStrictEqual(yield* Queue.take(results), {total: 0})

			const invalidated = yield* Deferred.make<void>()
			yield* Effect.addFinalizer(
				Function.constant(
					Effect.sync(
						reactivity.registerUnsafe(keys, () => {
							Deferred.doneUnsafe(invalidated, Effect.void)
						})
					)
				)
			)
			const write = pipe(
				sql`INSERT INTO writes VALUES (1)`,
				Reactivity.mutation(keys),
				sql.withTransaction,
				Effect.tap(Function.constant(Effect.map(Deferred.isDone(invalidated), fired => assert.isFalse(fired))))
			)
			assert.strictEqual(
				yield* Effect.flip(sql.withTransaction(Effect.andThen(write, Effect.fail('rolled back')))),
				'rolled back'
			)
			assert.isFalse(yield* Deferred.isDone(invalidated))
			assert.deepStrictEqual(yield* count(), {total: 0})

			yield* sql.withTransaction(write)
			assert.isTrue(yield* Deferred.isDone(invalidated))
			assert.deepStrictEqual(yield* Queue.take(results), {total: 1})
		})
	)
)
