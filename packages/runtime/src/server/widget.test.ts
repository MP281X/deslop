import {assert, it} from '@effect/vitest'

import {Array, Option} from 'effect'

import {HOURS, Hour, Tile, TileId} from '@deslop/components/wall'
import type {Health} from '@deslop/components/wall'

import {dayBeats, figureWidget} from './widget.ts'

const CALM = {figure: '2', words: 'up'}

function tile(
	id: string,
	health: Health,
	much = 1,
	more: {readonly brief?: Tile['brief']; readonly figure?: string; readonly within?: Tile['within']} = {}
) {
	return Tile.make({
		...more,
		facts: [],
		figure: more.figure ?? '3',
		health,
		hours: Array.makeBy(HOURS, () => Hour.make({health, much})),
		id: TileId.make(id),
		name: id,
		words: 'runs'
	})
}

function shown(tiles: readonly Tile[]) {
	const widget = figureWidget(tiles, CALM)
	return [widget.link, widget.scene.figure, widget.scene.words, widget.scene.health, widget.spoken]
}

it('counts an ordinary day, and names what is odd or broken, the broken one first', () => {
	const fine = tile('Trips', 'fine')
	const odd = tile('Stash', 'odd')
	assert.deepStrictEqual(shown([fine]), ['/', '2', 'up', 'fine', '2 up'])
	assert.deepStrictEqual(shown([fine, odd]), ['/?tile=Stash', 'Stash', '3 runs', 'odd', 'Stash, 3 runs'])
	assert.deepStrictEqual(shown([tile('Stash', 'odd', 1, {figure: '7.6×'})]), [
		'/?tile=Stash',
		'7.6×',
		'Stash',
		'odd',
		'Stash, 7.6× runs'
	])
	assert.deepStrictEqual(shown([fine, odd, tile('El Purcît', 'broken')]), [
		'/?tile=El%20Purc%C3%AEt',
		'El Purcît',
		'3 runs',
		'broken',
		'El Purcît, 3 runs'
	])
})

it('draws each hour from all its tiles, one far over its usual counting as full', () => {
	assert.deepStrictEqual(dayBeats([tile('a', 'fine', 9), tile('b', 'odd', 0)])[0], {health: 'odd', much: 0.5})
	assert.deepStrictEqual(dayBeats([])[0], {health: 'fine', much: 0})
})

it('lists every tile for the larger sizes, what needs a look first and in its own words', () => {
	const fine = tile('Trips', 'fine', 1, {brief: Option.some('110 MB')})
	const inside = tile('Caddy', 'fine', 1, {within: Option.some(TileId.make('helpers'))})
	const broken = tile('stash', 'broken', 1, {brief: Option.some('90 MB')})
	assert.deepStrictEqual(
		Array.map(figureWidget([fine, inside, broken], CALM).scene.tiles, drawn => [
			drawn.link,
			drawn.value,
			Option.isSome(drawn.picture)
		]),
		[
			['/?tile=stash', '3 runs', true],
			['/?tile=Trips', '110 MB', false]
		]
	)
})
