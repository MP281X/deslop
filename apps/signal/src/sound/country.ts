import {Array, Number, Option, Predicate} from 'effect'

import type {Ear} from './fight.ts'

import type {Land} from '#rules/land.ts'
import {clamp, forRange, larger, smooth} from '#rules/math.ts'
import {basin, FIELD, PITCH} from '#rules/watershed.ts'

export type Point = {readonly x: number; readonly y: number; readonly z: number}
export function distance(a: Point, b: Point) {
	return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
}
export function direction(ear: Ear, point: Point, radius: number) {
	const x = point.x - ear.ex
	const z = point.z - ear.ez
	const d = Math.hypot(x, point.y - ear.ey, z)
	return {gain: 1 - smooth(d, 2, radius), pan: clamp((x * ear.rx + z * ear.rz) / larger(2, d), -0.91, 0.91)}
}

function ground(land: Land, at: Point) {
	const x: number = at.x
	const y: number = at.y
	const z: number = at.z
	const walls = land.near(x, z, 5)
	const ruin = Array.some(walls, wall => wall.name === 'column' || wall.name === 'ruin' || wall.name === 'causeway')
	const place = Option.getOrUndefined(Array.findFirst(land.places, item => distance(item.spot, at) < 2.5))
	const stone =
		ruin ||
		Array.some(
			walls,
			wall => wall.y1 > y + 1.6 && (wall.name === 'box' || wall.name === 'post' || wall.name === 'outcrop')
		)
	const high = land.ground(x, z)
	return {
		crest:
			high > 28 &&
			Math.abs(y - high) < 1 &&
			Array.some(
				[
					[12, 0],
					[-12, 0],
					[0, 12],
					[0, -12]
				] as const,
				pair => land.ground(x + pair[0], z + pair[1]) < high - 8
			),
		site: place?.name ?? (ruin ? `${Math.floor(x / FIELD)}:${Math.floor(z / FIELD)}` : ''),
		stone
	}
}

// World-locked four metre sites, not a stereo bed that turns with the head.
// The Lagoon's curtain hits the pool west of the named lookout.
export function survey(land: Land, at: Point) {
	const result = {
		...ground(land, at),
		bird: Option.none<Point>(),
		cascade: {x: -7.9, y: 1, z: -6.2},
		rapids: Option.none<Point>(),
		ridge: Option.none<Point>()
	}
	Option.map(land.country, country => {
		const fall = country.map.gorgeAt(at.x, at.z)
		if (Predicate.isNotUndefined(fall)) result.cascade = {x: fall.x, y: fall.level, z: fall.z}
		const nearest = {tree: Infinity, water: Infinity, wind: Infinity}
		const a = Number.round(at.x / 4, 0)
		const b = Number.round(at.z / 4, 0)
		forRange(a - 4, a + 5, i => {
			forRange(b - 4, b + 5, j => {
				const x = i * 4
				const z = j * 4
				const node = country.map.node(Number.round(x / PITCH, 0), Number.round(z / PITCH, 0))
				const d = distance({x, y: node.bed, z}, at)
				if (node.water > 0 && node.water > node.bed + 0.07 && d < nearest.water) {
					nearest.water = d
					result.rapids = Option.some({x, y: node.water, z})
				}
				if (node.bed > 47 && d < nearest.wind && i % 3 === 0 && j % 3 === 0) {
					nearest.wind = d
					result.ridge = Option.some({x, y: node.bed + 4, z})
				}
				if (
					node.bed > node.water &&
					node.bed < 36 &&
					(node.grove > 0.08 || basin(x, z)) &&
					i % 3 === 0 &&
					j % 3 === 0 &&
					d < nearest.tree
				) {
					nearest.tree = d
					result.bird = Option.some({x, y: node.bed + 3, z})
				}
			})
		})
	})
	return result
}
