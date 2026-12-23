import {Effect, Schema} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {AuthError} from '@deslop/runtime/shared/auth'

export class ItemsError extends Schema.TaggedError<ItemsError, {readonly brand: unique symbol}>()('ItemsError', {
	cause: Schema.OptionFromOptional(Schema.Defect()).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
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

// What is submitted to add an item. Decoding trims the title and refuses an empty one, so the draft is decoded once, at submit, and the server decodes the same way.
export class CreateItem extends Schema.Class<CreateItem, {readonly brand: unique symbol}>('template-app/CreateItem')({
	title: Schema.Trim.check(Schema.isNonEmpty())
}) {}

// part: web, iphone
export const ItemsRpcs = RpcGroup.make(
	Rpc.make('items.create', {error: Schema.Union([AuthError, ItemsError]), payload: CreateItem}),
	Rpc.make('items.watch', {error: Schema.Union([AuthError, ItemsError]), stream: true, success: Schema.Array(Item)})
)
// end part
