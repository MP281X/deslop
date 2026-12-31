// What of the land can be heard from a place, by its own record and those of what stands there.
import {Array, Number, Option, Predicate} from 'effect'

import {distance} from './ear.ts'
import type {Point} from './ear.ts'

import type {Biome} from '#rules/biome.ts'
import type {Land} from '#rules/land.ts'
import {forRange, larger} from '#rules/math.ts'
import {structureOf} from '#rules/structures.ts'
import {FIELD, PITCH, basin} from '#rules/survey.ts'

// A cliff's edge falls away within so many metres to one of its sides.
const ROUND = [
	[12, 0],
	[-12, 0],
	[0, 12],
	[0, -12]
] as const
// The Lagoon's curtain hits the pool west of the named lookout.
const CURTAIN: Point = {x: -7.9, y: 1, z: -6.2}
const NOTHING = {bird: Option.none<Point>(), rapids: Option.none<Point>(), ridge: Option.none<Point>()}

function onCrest(land: Land, at: Point) {
	const high = land.ground(at.x, at.z)
	return (
		Option.exists(land.country, country => high > country.map.biomeAt(at.x, at.z).sounds.crest) &&
		Math.abs(at.y - high) < 1 &&
		Array.some(ROUND, step => land.ground(at.x + step[0], at.z + step[1]) < high - 8)
	)
}

function ground(land: Land, at: Point) {
	const walls = land.near(at.x, at.z, 5)
	const ruin = Array.some(walls, wall => structureOf(wall).sound === 'ruin')
	const place = Array.findFirst(land.places, item => distance(item.spot, at) < 2.5)
	const field = ruin ? `${Math.floor(at.x / FIELD)}:${Math.floor(at.z / FIELD)}` : ''
	return {
		crest: onCrest(land, at),
		site: Option.match(place, {onNone: () => field, onSome: item => item.name}),
		stone: ruin || Array.some(walls, wall => wall.y1 > at.y + 1.6 && structureOf(wall).sound === 'stone')
	}
}

class Nearest {
	at = Option.none<Point>()
	private far = Infinity
	private readonly from: Point
	constructor(from: Point) {
		this.from = from
	}
	offer(spot: Point, above: number) {
		const far = distance(spot, this.from)
		if (far >= this.far) return
		this.far = far
		this.at = Option.some({...spot, y: spot.y + above})
	}
}

export function survey(land: Land, at: Point) {
	const country = Option.getOrUndefined(land.country)
	if (Predicate.isUndefined(country)) return {...ground(land, at), ...NOTHING, cascade: CURTAIN}
	const sounds: Biome['sounds'] = country.map.biomeAt(at.x, at.z).sounds
	const bird = new Nearest(at)
	const rapids = new Nearest(at)
	const ridge = new Nearest(at)
	const a = Number.round(at.x / 4, 0)
	const b = Number.round(at.z / 4, 0)
	// World-locked four metre sites, not a stereo bed that turns with the head.
	forRange(a - 4, a + 5, i => {
		forRange(b - 4, b + 5, j => {
			const x = i * 4
			const z = j * 4
			const node = country.map.node(Number.round(x / PITCH, 0), Number.round(z / PITCH, 0))
			const spot = {x, y: node.bed, z}
			if (node.water > larger(0, node.bed + 0.07)) rapids.offer(spot, node.water - node.bed)
			if (i % 3 !== 0 || j % 3 !== 0) return
			if (node.bed > sounds.wind) ridge.offer(spot, 4)
			if (node.bed <= node.water || node.bed >= sounds.birds.below) return
			if (node.grove > sounds.birds.grove || basin(x, z)) bird.offer(spot, 3)
		})
	})
	const fall = country.map.gorgeAt(at.x, at.z)
	return {
		...ground(land, at),
		bird: bird.at,
		cascade: Predicate.isUndefined(fall) ? CURTAIN : {x: fall.x, y: fall.level, z: fall.z},
		rapids: rapids.at,
		ridge: ridge.at
	}
}
