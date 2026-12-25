import {assert, it} from '@effect/vitest'

import {Array, DateTime, Number, Option, Schema, Struct} from 'effect'

import {Hour, Tile, TileId, Wall, planOf} from './wall.ts'
import type {Health} from './wall.ts'

function tile(id: string, health: Health, more: Partial<Tile> = {}) {
	return Tile.make({
		facts: [],
		figure: '1',
		health,
		hours: [],
		id: TileId.make(id),
		name: id,
		words: 'seconds',
		...more
	})
}

it('leaves no empty cell on a wall, however many tiles it holds and whichever leads', () => {
	for (const count of Array.range(2, 12)) {
		for (const health of ['fine', 'odd', 'broken'] as const) {
			for (const wide of [false, true]) {
				for (const opened of [false, true]) {
					const plan = planOf(count, {health, opened, wide})
					const cells = Number.decrement(count) + plan.lead.across * plan.lead.down + Number.decrement(plan.last)
					assert.strictEqual(cells % plan.columns, 0, `${count} ${health} ${wide} ${opened}`)
					assert.isAtMost(plan.last, plan.columns)
				}
			}
		}
	}
})

it('gives a tile alone the whole wall', () => {
	for (const health of ['fine', 'odd', 'broken'] as const) {
		for (const wide of [false, true]) {
			const plan = planOf(1, {health, opened: wide, wide})
			assert.strictEqual(plan.lead.across, plan.columns)
		}
	}
})

it('stands fine tiles evenly across a wide wall, also one that holds none yet', () => {
	for (const count of [0, 1, 2, 3, 4]) {
		assert.deepStrictEqual(planOf(count, {health: 'fine', opened: false, wide: true}), {
			columns: Number.max(count, 1),
			last: 1,
			lead: {across: 1, down: 1}
		})
	}
})

it('stands more fine tiles on an open Duo in as even rows as it has room for', () => {
	assert.deepStrictEqual(
		Array.map([5, 6, 7, 8, 9, 10, 11, 12], count => {
			const plan = planOf(count, {health: 'fine', opened: false, wide: true})
			return [plan.columns, plan.last]
		}),
		[
			[5, 1],
			[3, 1],
			[4, 2],
			[4, 1],
			[3, 1],
			[5, 1],
			[4, 2],
			[4, 1]
		]
	)
})

it('keeps a broken tile no taller than the tiles beside it', () => {
	assert.strictEqual(planOf(3, {health: 'broken', opened: false, wide: false}).lead.down, 2)
	assert.strictEqual(planOf(12, {health: 'broken', opened: false, wide: false}).lead.down, 3)
})

it('puts what needs a look first, the broken before the odd, and keeps the others where they are', () => {
	const wall = Wall.make({tiles: [tile('a', 'fine'), tile('b', 'odd'), tile('c', 'broken'), tile('d', 'fine')]})
	assert.deepStrictEqual(Array.map(Wall.drawn(wall), Struct.get('id')), ['c', 'a', 'b', 'd'])
	assert.strictEqual(Wall.health(wall), 'broken')
})

it('leaves out what has nothing to say, unless it is opened, and gives it back at the end while somebody looks', () => {
	const first = Wall.make({tiles: [tile('a', 'fine'), tile('b', 'fine', {quiet: true}), tile('c', 'fine')]})
	assert.deepStrictEqual(Array.map(Wall.drawn(first), Struct.get('id')), ['a', 'c'])
	assert.deepStrictEqual(Array.map(Wall.drawn(first, Option.some('b')), Struct.get('id')), ['a', 'b', 'c'])
	// Later the one left out says something, and one that stood there no longer does.
	const later = Wall.make({tiles: [tile('b', 'fine'), tile('a', 'fine', {quiet: true}), tile('c', 'fine')]})
	const seated = Wall.seated(later, Wall.resting(first))
	assert.deepStrictEqual(Array.map(Wall.drawn(seated), Struct.get('id')), ['a', 'c', 'b'])
	assert.deepStrictEqual(Array.map(Wall.drawn(later), Struct.get('id')), ['b', 'c'])
	// Opened while it still says nothing, it keeps its place.
	const linked = Wall.seated(first, Wall.resting(first))
	assert.deepStrictEqual(Array.map(Wall.drawn(linked, Option.some('b')), Struct.get('id')), ['a', 'b', 'c'])
	// It leads at once when it needs a look.
	const odd = Wall.make({tiles: [tile('a', 'fine'), tile('b', 'odd'), tile('c', 'fine')]})
	assert.deepStrictEqual(Array.map(Wall.drawn(Wall.seated(odd, Wall.resting(first))), Struct.get('id')), [
		'b',
		'a',
		'c'
	])
})

it('stands a held tile inside its holder, which leaves the wall and opens there', () => {
	const inner = Tile.make({...Struct.omit(tile('b', 'fine'), []), within: Option.some(TileId.make('c'))})
	const wall = Wall.make({tiles: [tile('a', 'fine'), inner, tile('c', 'fine')]})
	const opened = Wall.opened(wall, Option.some('b'))
	assert.deepStrictEqual(Array.map(Wall.drawn(wall), Struct.get('id')), ['a', 'c'])
	assert.deepStrictEqual(Array.map(Wall.held(wall, TileId.make('c')), Struct.get('id')), ['b'])
	assert.isTrue(Option.exists(opened, found => found.tile.id === 'b' && found.on.id === 'c'))
	assert.isTrue(Option.isNone(Wall.opened(wall, Option.some('gone'))))
})

it('reads a wall kept before tiles had shares', () => {
	const wall = Schema.encodeSync(Wall)(Wall.make({tiles: [tile('a', 'fine')]}))
	assert.deepStrictEqual(
		Array.map(
			Schema.decodeSync(Wall)({tiles: Array.map(wall.tiles, Struct.omit(['parts']))}).tiles,
			Struct.get('parts')
		),
		[[]]
	)
})

it('draws a usual hour as a dot and one two and a half times the usual at full height', () => {
	assert.deepStrictEqual(
		Array.map([0, 1, 1.8, 2.6, 9], much => Number.round(Hour.reach(Hour.make({health: 'fine', much})), 2)),
		[0, 0, 0.5, 1, 1]
	)
})

it('reads an hour from before times and peaks existed, and names a peak without repeating its figure', () => {
	const old = Schema.decodeSync(Hour)({health: 'fine', much: 1.5})
	assert.deepStrictEqual([old.at, old.peak, old.value], [Option.none(), false, Option.none()])
	const day = DateTime.makeUnsafe('2026-12-20T12:00:00Z')
	const today = DateTime.makeUnsafe('2026-12-24T12:00:00Z')
	const days = [
		Hour.make({at: Option.some(day), health: 'fine', much: 2.6, peak: true, value: Option.some('$4.12')}),
		Hour.make({at: Option.some(today), health: 'fine', much: 1, value: Option.some('$0.50')})
	]
	assert.deepStrictEqual(
		[
			Hour.peakText(days, {days: true, prefix: 'Peak ', shown: '$12.40'}),
			Hour.peakText(days, {days: true, prefix: 'Peak ', shown: '$4.12'}),
			Hour.peakText([old], {days: false, prefix: 'Peak '})
		],
		[Option.some('Peak $4.12 · 20 Dec'), Option.some('Peak 20 Dec'), Option.none()]
	)
})
