import {assert, it} from '@effect/vitest'

import {Array, Order, pipe, Schema, Struct} from 'effect'

import {listReducer} from './list.ts'

class Item extends Schema.Class<Item, {readonly brand: unique symbol}>('list.test/Item')({
	at: Schema.Literals([1, 2]),
	id: Schema.Literals(['a', 'b', 'c', 'd'])
}) {}

const byTime = Order.mapInput(Order.Number, (item: Item) => item.at)
const shown = Order.combine(
	byTime,
	Order.mapInput(Order.String, (item: Item) => item.id)
)
const apply = listReducer(byTime, Struct.get('id'), Order.String)
const distinct = Array.dedupeWith((left: Item, right: Item) => left.id === right.id)

it.prop(
	'folding the changes back gives the list the server holds, ties in key order, whatever was shown before',
	[Schema.Array(Item), Schema.Array(Item), Schema.Array(Item)],
	drawn => {
		const before = distinct(drawn[1])
		const next = distinct(drawn[2])
		const held = apply(drawn[0], {removed: [], reset: true, upserted: before})
		const folded = apply(held, {
			removed: pipe(before, Array.map(Struct.get('id')), Array.difference(Array.map(next, Struct.get('id')))),
			reset: false,
			upserted: Array.difference(next, before)
		})
		assert.deepStrictEqual([held, folded], [Array.sort(before, shown), Array.sort(next, shown)])
	}
)
