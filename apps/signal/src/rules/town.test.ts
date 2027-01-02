import {assert, it} from '@effect/vitest'

import {Array, Function, HashSet, MutableHashSet, Number, Option, Struct, pipe} from 'effect'

import {Country} from './country.ts'
import {exactHypot} from './exact.ts'
import {handlingOf} from './handling.ts'
import {STOREY} from './house.ts'
import {forRange} from './math.ts'
import {FIELD, fieldKey, REALM} from './survey.ts'
import {terrain} from './terrain.ts'
import type {Floor} from './terrain.ts'
import {rowAt, signature} from './ward.ts'
import type {Site} from './ward.ts'
import {courtsOf, EMPTY_PLANS, watchesOf} from './watershed.ts'

import {createTestLand} from '#test/land.ts'

// The realms around the start, looked at one after another.
function firstOf<A>(country: Country, pick: (place: readonly Site[]) => Option.Option<A>) {
	return pipe(
		Array.range(0, 35),
		Array.findFirst(k =>
			pipe(
				country.map.townAt(((k % 6) - 2.5) * REALM, (Math.floor(k / 6) - 2.5) * REALM),
				Option.fromUndefinedOr,
				Option.flatMap(town => Array.findFirst(town.places, pick))
			)
		),
		Option.getOrThrow
	)
}

// Everywhere one can walk to from the lowest street without leaving the ward.
function walk(country: Country, site: Site) {
	const grid = terrain(country.land(createTestLand()), handlingOf({}).ground)
	const seen = MutableHashSet.empty<Floor>()
	const queue = {next: Array.empty<Floor>()}
	function visit(floor: Floor) {
		if (MutableHashSet.has(seen, floor) || site.beyond(floor.at.x, floor.at.z) > 6) return
		MutableHashSet.add(seen, floor)
		queue.next[queue.next.length] = floor
	}
	const x = Number.round(site.frame.east(site.options.length / 2, 2) * 2, 0)
	const z = Number.round(site.frame.south(site.options.length / 2, 2) * 2, 0)
	forRange(0, 49, k => {
		for (const floor of grid.floors(x + (k % 7) - 3, z + Math.floor(k / 7) - 3)) {
			if (Math.abs(floor.at.y - site.options.y) < 0.7) visit(floor)
		}
	})
	while (Array.isArrayNonEmpty(queue.next)) {
		const front = queue.next
		queue.next = []
		for (const way of Array.flatMap(front, floor => Array.filter(grid.passages(floor), one => one.kind === 0))) {
			visit(way.floor)
		}
	}
	return Array.fromIterable(seen)
}

it.each(['comb', 'open', 'root', 'split'] as const)('walks every street and storey of a %s ward', style => {
	const country = new Country(Function.constant(1))
	const site = firstOf(country, place =>
		Array.findFirst(place, one => one.options.style === style && one.options.rise === 1 && one.options.length <= 38)
	)
	const reached = walk(country, site)
	function reaches(u: number, v: number, y: number) {
		return Array.some(
			reached,
			floor =>
				Math.abs(floor.at.y - y) < 0.45 &&
				exactHypot(floor.at.x - site.frame.east(u, v), floor.at.z - site.frame.south(u, v)) < 3
		)
	}
	forRange(0, Number.increment(site.options.rows), row => {
		assert.isTrue(reaches(site.options.length / 2, rowAt(row) + 2.6, site.options.y + row * STOREY))
	})
	for (const home of site.ward.houses) {
		forRange(0, home.storeys, storey => {
			assert.isTrue(reaches(home.u + home.width / 2, home.v + home.depth / 2, home.y + storey * STOREY))
		})
	}
})

it('gives no ward two houses of one shape and makes a third of them a way through', () => {
	const count = {homes: 0, through: 0}
	firstOf(new Country(Function.constant(1)), place => {
		for (const site of Array.filter(place, one => one.options.rise === 1)) {
			assert.strictEqual(
				HashSet.size(HashSet.fromIterable(Array.map(site.ward.houses, signature))),
				site.ward.houses.length
			)
			count.homes += site.ward.houses.length
			count.through += Array.countBy(site.ward.houses, home => home.exit > 0)
		}
		return Option.liftPredicate(count, one => one.homes > 100)
	})
	assert.isAtLeast(count.through / count.homes, 1 / 3)
})

function built(country: Country, i: number, j: number) {
	const field = country.field(i, j)
	return {
		roads: field.roads,
		stamps: field.stamps,
		walls: Array.map(field.walls, wall => [wall.name, wall.centre.x, wall.centre.z, wall.y0, wall.y1])
	}
}

it('builds the same land whether it was prepared ahead or asked for at once', () => {
	const walker = new Country(Function.constant(1))
	const at = firstOf(walker, place => Option.map(Array.head(place), site => site.options.at))
	forRange(0, 2500, () => {
		walker.scout(at.x, at.z)
	})
	const asked = new Country(Function.constant(1))
	const town = Option.getOrThrow(walker.map.realm(at.x, at.z).value.town)
	const x = Math.floor(at.x / REALM)
	const z = Math.floor(at.z / REALM)
	asked.map.plans = {
		...EMPTY_PLANS,
		exits: {[fieldKey(x, z)]: walker.map.exitsOf(x, z)},
		towns: {[fieldKey(x, z)]: Array.map(town.places, place => Array.map(place, Struct.get('options')))}
	}
	assert.deepEqual(asked.map.townAt(at.x, at.z)?.falls, town.falls)
	for (const a of [1, 0, -1]) {
		for (const b of [0, 1, -1]) {
			const i = Math.floor(at.x / FIELD) + a
			const j = Math.floor(at.z / FIELD) + b
			assert.deepEqual(built(asked, i, j), built(walker, i, j))
		}
	}
})

it('keeps the same court and lookout on either side of the planned region', () => {
	const fresh = new Country(Function.constant(1))
	const planned = new Country(Function.constant(1))
	planned.map.plans = {...EMPTY_PLANS, courts: courtsOf(fresh.map, 4), watches: watchesOf(fresh.map, 5)}
	forRange(-6, 6, i => {
		forRange(-6, 6, j => {
			assert.deepEqual(planned.map.districts.of(i, j), fresh.map.districts.of(i, j))
			assert.deepEqual(planned.map.stations.of(i, j), fresh.map.stations.of(i, j))
		})
	})
})
