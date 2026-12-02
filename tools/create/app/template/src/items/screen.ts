import {Array, Option, Schema, String} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {CreateItem, Item} from './contract.ts'

const ItemsRead = AsyncResult.Schema({error: Schema.Unknown, success: Schema.Array(Item)})
export type ItemsRead = typeof ItemsRead.Type

export type Draft = typeof Draft.Type
const Draft = Schema.Struct({pending: Schema.Boolean, problem: Schema.UndefinedOr(Schema.String), title: Schema.String})
export const itemsFields = {draft: Schema.UndefinedOr(Draft), items: ItemsRead}
export const itemsMessages = {
	Add: {},
	AddFailed: {problem: Schema.String},
	Added: {},
	CancelAdd: {},
	EditTitle: {title: Schema.String},
	Items: {result: ItemsRead},
	OpenAdd: {},
	Select: {id: Schema.String}
}

export function titleToAdd(draft: Draft) {
	const title = String.trim(draft.title)
	if (draft.pending || !Schema.is(CreateItem.fields.title)(title)) return undefined
	return title
}

export function rowsOf(items: ItemsRead) {
	return Option.getOrElse(AsyncResult.value(items), Array.empty<Item>)
}

export function listItem(item: Item) {
	return {id: item.id, line: item.line, title: item.title}
}
