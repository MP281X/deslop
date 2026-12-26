import {assert, it} from '@effect/vitest'

import {Array, DateTime, Number, Option, Schema, Struct} from 'effect'

import {inZone} from './format.ts'
import {Hour, Tile, TileId, Wall, planOf, plansOf, standingFailures} from './wall.ts'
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

it('stands every tile but the first at one size, whatever their number, and what needs a look over two columns at least', () => {
	for (const layout of Array.cartesianWith([false, true], [false, true], (troubled, wide) => ({
		opened: false,
		troubled,
		wide
	}))) {
		for (const count of Array.range(1, 16)) {
			const plan = planOf(count, layout)
			const cells = Number.decrement(count) + plan.lead.across * plan.lead.down
			assert.strictEqual(cells % plan.columns, 0, `${count} tiles`)
			assert.isTrue(count === 1 || !layout.troubled || plan.lead.across > 1)
			// Those beside a lead of two rows fill both.
			assert.isTrue(Number.decrement(count) >= (plan.columns - plan.lead.across) * plan.lead.down)
		}
	}
})

it('makes room for a smaller tile only where it opens among the large ones', () => {
	const large = Wall.waiting(7).tiles
	assert.deepStrictEqual(plansOf(large, Option.some('signal')), {
		narrow: planOf(7, {opened: true, troubled: false, wide: false}),
		wide: planOf(8, {opened: true, troubled: false, wide: true})
	})
})

it('puts what needs a look first: what fails now, what failed and is not solved, the newest first, what is odd, then the others in their places', () => {
	const wall = Wall.make({
		tiles: [
			tile('a', 'fine'),
			tile('b', 'odd'),
			tile('c', 'broken', {past: Option.some(DateTime.makeUnsafe(1))}),
			tile('d', 'fine'),
			tile('e', 'broken'),
			tile('f', 'broken', {past: Option.some(DateTime.makeUnsafe(2))})
		]
	})
	assert.deepStrictEqual(Array.map(Wall.drawn(wall), Struct.get('id')), ['e', 'f', 'c', 'b', 'a', 'd'])
})

it('keeps what failed until a newer release solved it or a week passed, however quiet it is, and counts the rest from the newest', () => {
	const now = DateTime.makeUnsafe('2026-12-26T12:00:00Z')
	function told(...failures: readonly (readonly [hours: number, solved: boolean])[]) {
		return Option.map(
			standingFailures(
				Array.map(failures, failure => ({
					at: DateTime.subtract(now, {hours: failure[0]}),
					count: 20,
					solved: failure[1]
				})),
				{now, words: ['failed', 'failed']}
			),
			found => [found.tile.figure, found.tile.words, found.tile.brief]
		)
	}
	assert.deepStrictEqual(told([1, true], [169, false]), Option.none())
	assert.deepStrictEqual(told([167, false]), Option.some(['20', 'failed 19 Dec', Option.none()]))
	const when = `at ${inZone(DateTime.subtract(now, {hours: 1}), 'minute')}`
	assert.deepStrictEqual(
		told([50, false], [1, false], [2, true]),
		Option.some(['40', `failed ${when}`, Option.some(`40 ${when}`)])
	)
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

it('keeps that a failure said why, and none of its words', () => {
	const wall = Wall.make({
		tiles: [tile('a', 'fine'), Tile.make({...Struct.omit(tile('b', 'broken'), []), cause: Option.some('Its words')})]
	})
	assert.deepStrictEqual(Array.map(Wall.kept(wall).tiles, Struct.get('cause')), [Option.none(), Option.some('')])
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

it('fits counts over a tile without dropping the units of other readings', () => {
	assert.deepStrictEqual(
		Array.map(['1 run', '1,214 runs', '0 calls', '12 calls', '$1.10', '7 %', 'Used'], value => Hour.short(value)),
		['1', '1.2K', '0', '12', '$1.10', '7 %', 'Used']
	)
})
