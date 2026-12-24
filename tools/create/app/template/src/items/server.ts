import {Array, Context, Effect, Layer, Option, Schema, Struct} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {Model} from 'effect/schema'
import {Migrator, SqlClient, SqlSchema} from 'effect/sql'

import {SymbolName} from '@deslop/components/model'
import {Tile, TileAction, TileActionId, TileId, TileMark, Wall} from '@deslop/components/wall'
import {WallError} from '@deslop/runtime/shared/wall'

import {migrations} from './migrations.ts'

class Item extends Model.Class<Item>('Item')({count: Schema.Int, id: TileId, name: Schema.String, symbol: SymbolName}) {
	static readonly table = 'items'
}

const COUNT = TileAction.make({id: TileActionId.make('count'), label: 'Count one more'})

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
								action: Option.some(COUNT),
								facts: [],
								figure: `${item.count}`,
								health: 'fine',
								hours: [],
								id: item.id,
								mark: Option.some(TileMark.cases.Symbol.make(Struct.pick(item, ['symbol']))),
								name: item.name,
								words: 'counted'
							})
						)
					})
			}
		)
		return {
			count: Effect.fn('Items.count')(
				function* (id: TileId) {
					yield* sql`UPDATE ${sql(Item.table)} SET count = count + 1 WHERE id = ${id}`
				},
				Reactivity.mutation(['items']),
				Effect.mapError(cause => WallError.make({cause: Option.some(cause), message: 'The item could not be counted.'}))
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
