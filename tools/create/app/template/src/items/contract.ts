import {Schema} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {AuthError} from '@deslop/runtime/shared/auth'

export class ItemsError extends Schema.TaggedError<ItemsError, {readonly brand: unique symbol}>()('ItemsError', {
	cause: Schema.OptionFromOptional(Schema.Defect()),
	message: Schema.String
}) {}

export type ItemId = typeof ItemId.Type
export const ItemId = Schema.String.pipe(Schema.brand('ItemId'))

export class Item extends Model.Class<Item>('Item')({
	body: Schema.String,
	id: ItemId,
	line: Schema.String,
	title: Schema.String
}) {
	static readonly table = 'items'
}

export type CreateItem = typeof CreateItem.Type
export const CreateItem = Schema.Struct({title: Schema.Trimmed.check(Schema.isNonEmpty())})
export const ItemsRpcs = RpcGroup.make(
	Rpc.make('items.create', {error: Schema.Union([AuthError, ItemsError]), payload: CreateItem}),
	Rpc.make('items.watch', {error: Schema.Union([AuthError, ItemsError]), stream: true, success: Schema.Array(Item)})
)
