import {Array, Context, Effect, Layer, Option, Schema, Struct} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {Model} from 'effect/schema'
import {Migrator, SqlClient, SqlSchema} from 'effect/sql'

import {deleteTitle} from '@deslop/components/components'
import {SymbolName} from '@deslop/components/model'
import {Tile, TileActionId, TileId, TileMark, TileRemoval, Wall} from '@deslop/components/wall'
import {WallError} from '@deslop/runtime/shared/wall'

import {migrations} from './migrations.ts'

class Item extends Model.Class<Item>('Item')({count: Schema.Int, id: TileId, name: Schema.String, symbol: SymbolName}) {
	static readonly table = 'items'
}

const REMOVE = TileActionId.make('remove')

// The whole screen, worked out once for the web, the iPhone and the card in T3, and what its tiles do.
export class Items extends Context.Service<Items>()('@deslop/template-app/items/server/Items', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const wall = Effect.mapBoth(
			SqlSchema.findAll({
				Request: Schema.Void,
				Result: Item,
				execute: () => sql`SELECT * FROM ${sql(Item.table)} ORDER BY name`
			})(),
			{
				onFailure: cause => WallError.make({cause: Option.some(cause), message: 'The items could not be read.'}),
				onSuccess: items =>
					Wall.make({
						tiles: Array.map(items, item =>
							Tile.make({
								facts: [],
								figure: `${item.count}`,
								health: 'fine',
								hours: [],
								id: item.id,
								mark: Option.some(TileMark.cases.Symbol.make(Struct.pick(item, ['symbol']))),
								name: item.name,
								removal: Option.some(TileRemoval.make({id: REMOVE, kind: 'delete', question: deleteTitle(item.name)})),
								words: 'counted'
							})
						)
					})
			}
		)
		return {
			remove: Effect.fn('Items.remove')(
				function* (id: TileId) {
					yield* sql`DELETE FROM ${sql(Item.table)} WHERE id = ${id}`
				},
				Reactivity.mutation(['items']),
				Effect.mapError(cause => WallError.make({cause: Option.some(cause), message: 'The item could not be deleted.'}))
			),
			wall,
			// The wall now, and again after each change.
			watch: Reactivity.stream(wall, ['items'])
		}
	})
}) {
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
