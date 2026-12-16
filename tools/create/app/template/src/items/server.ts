import {Context, Effect, Layer, Option, Schema} from 'effect'

import {SecureRandom} from 'effect/crypto'
import {Reactivity} from 'effect/reactivity'
import {Migrator, SqlClient, SqlSchema} from 'effect/sql'

import {CreateItem, Item, ItemId, ItemsError} from './contract.ts'
import {migrations} from './migrations.ts'

export class Items extends Context.Service<Items>()('@deslop/template-app/items/server/Items', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const random = yield* SecureRandom.SecureRandom
		const insert = SqlSchema.void({
			Request: Schema.Struct({...CreateItem.fields, id: ItemId}),
			execute: item =>
				sql`INSERT INTO ${sql(Item.table)} (id, title, line, body) VALUES (${item.id}, ${item.title}, 'Added item', '')`
		})
		const items = Effect.mapError(
			SqlSchema.findAll({
				Request: Schema.Void,
				Result: Item,
				execute: () => sql`SELECT * FROM ${sql(Item.table)} ORDER BY title`
			})(),
			cause => ItemsError.make({cause: Option.some(cause), message: 'The items could not be read.'})
		)
		return {
			create: Effect.fn('Items.create')(
				function* (input: CreateItem) {
					yield* insert({id: ItemId.make(yield* random.uuidV4()), title: input.title})
				},
				Reactivity.mutation(['items']),
				sql.withTransaction,
				Effect.mapError(cause => ItemsError.make({cause: Option.some(cause), message: 'The item could not be added.'}))
			),
			detail: Effect.fn('Items.detail')(
				SqlSchema.findOneOption({
					Request: ItemId,
					Result: Schema.Struct({body: Schema.String}),
					execute: id => sql`SELECT body FROM ${sql(Item.table)} WHERE id = ${id}`
				}),
				Effect.mapError(cause => ItemsError.make({cause: Option.some(cause), message: 'The item could not be read.'}))
			),
			list: items,
			// The items now, and again after each change to them.
			watch: Reactivity.stream(items, ['items'])
		}
	})
}) {
	// The table this service owns, made and changed at start in one transaction; one statement per `sql` call, since SQLite runs only the first statement of a string.
	static readonly migrations = Layer.effectDiscard(
		Migrator.make({})({loader: Migrator.fromRecord(migrations), table: 'items_migrations'})
	)

	static readonly layer = Layer.provide(Layer.effect(this, this.make), this.migrations)
}

declare module 'effect/reactivity/Reactivity' {
	interface Keys {
		readonly items: never
	}
}
