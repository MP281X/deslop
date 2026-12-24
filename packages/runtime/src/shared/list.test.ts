import {assert, it} from '@effect/vitest'

import {Array, Effect, Fiber, Order, Schedule, Schema, Stream, Struct} from 'effect'

import {TestClock} from 'effect/testing'

import {listEvents, listReducer} from './list.ts'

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

it.effect.prop(
	'folding the changes back gives the list the server holds, ties in key order, and an unchanged list sends nothing',
	[Schema.NonEmptyArray(Schema.Array(Item)), Schema.Array(Item)],
	Effect.fnUntraced(function* (drawn) {
		const lists = Array.map(
			drawn[0],
			Array.dedupeWith((left, right) => left.id === right.id)
		)
		const events = yield* listEvents(
			Stream.schedule(Stream.fromIterable(lists), Schedule.spaced('1 second')),
			Struct.get('id')
		).pipe(
			// A reader slower than the lists come still ends on the newest.
			Stream.tap(() => Effect.sleep('3 seconds')),
			Stream.runCollect,
			Effect.forkChild
		)
		yield* TestClock.adjust('1 hour')
		const sent = yield* Fiber.join(events)
		// A client that connects again still holds what it was shown before.
		const held = Array.scan(sent, drawn[1], apply)
		assert.deepStrictEqual(Array.lastNonEmpty(held), Array.sort(Array.lastNonEmpty(lists), shown))
		// The first event is the whole list; each after it holds only what is new.
		const steps = Array.zip(sent, held)
		for (const step of Array.drop(steps, 1)) {
			assert.isAbove(step[0].removed.length + step[0].upserted.length, 0)
			assert.deepStrictEqual(Array.intersection(step[0].upserted, step[1]), [])
		}
	})
)
