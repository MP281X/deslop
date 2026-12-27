import {Schema} from 'effect'

import {Model} from 'effect/schema'

import {SymbolName} from '@deslop/components/model'
import {TileId} from '@deslop/components/wall'

export class Item extends Model.Class<Item>('Item')({
	count: Schema.Int,
	id: TileId,
	name: Schema.String,
	symbol: SymbolName
}) {
	static readonly table = 'items'
}
