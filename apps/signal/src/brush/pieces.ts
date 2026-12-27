// What several strokes are made of: loose pieces, marks on the floor, puffs and splashes.
import {Number, Predicate} from 'effect'

import type {Cards, Clip} from './cards.ts'
import type {Stuff} from './colours.ts'
import {FLOOR, NOWHERE} from './daylight.ts'
import type {Spot} from './daylight.ts'

import {forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const FALL = 13

// One thing that happened: where, which way (one long), how strongly (1 is usual) and on what.
export type Stroke = {readonly at: Vec3; readonly power: number; readonly spot: Spot; readonly way: Vec3}

// The floor's own colour, a little greyed.
export function floorTint(share: number) {
	const grey = (Number.sumAll(FLOOR) / 3) * 0.4
	return [
		(FLOOR[0] * 0.6 + grey) * share,
		(FLOOR[1] * 0.6 + grey) * share,
		(FLOOR[2] * 0.6 + grey) * share
	] satisfies Vec3
}

function tintOf(options: {readonly tint?: number}) {
	return Predicate.isUndefined(options.tint) ? ([1, 1, 1] satisfies Vec3) : floorTint(options.tint)
}

export function moved(at: Vec3, way: Vec3, by: number, up = 0) {
	return [at[0] + way[0] * by, at[1] + up, at[2] + way[2] * by] satisfies Vec3
}

export type Recipe = (cards: Cards, stroke: Stroke) => void

export const SIDES = [-1, 1] as const

export function flat(way: Vec3, by = 1) {
	return [way[0] * by, 0, way[2] * by] satisfies Vec3
}

export type PiecesOptions = {
	readonly at: Vec3
	readonly clip: Clip
	readonly count: number
	readonly life: number
	readonly size: number
	readonly speed: number
	readonly spread: number
	readonly stuff: Stuff
	// How much of the floor's colour they take instead of their own.
	readonly tint?: number
	readonly way: Vec3
}

// Loose pieces thrown along a way: they fall, bounce once and lie, or go over the edge. Sparks burn out instead.
export function scatter(cards: Cards, spot: Spot, pieces: PiecesOptions) {
	const isSpark = pieces.clip === 'spark'
	forRange(0, pieces.count, i => {
		const size = pieces.size * (0.6 + 0.8 * cards.random())
		const card = cards.card('bits', pieces.clip, isSpark ? 'fly' : 'face', pieces.at, size, pieces.stuff)
		const speed = pieces.speed * (0.45 + 0.8 * cards.random())
		const x = (pieces.way[0] + (cards.random() - 0.5) * pieces.spread) * speed
		const y = (pieces.way[1] + (cards.random() - 0.3) * pieces.spread) * speed + 0.6
		const z = (pieces.way[2] + (cards.random() - 0.5) * pieces.spread) * speed
		const life = pieces.life * (0.75 + 0.5 * cards.random())
		const turn = cards.random() * 6
		// They come out of the drawing one behind the other, not all from one point.
		const ahead = 0.025 + (0.055 * Number.increment(i)) / pieces.count
		const high = Number.max(0.05, pieces.at[1] - spot.y)
		const lands = (y + Math.sqrt(y * y + 2 * FALL * high)) / FALL
		const floor = cards.floorAt(pieces.at[0] + x * lands, pieces.at[1], pieces.at[2] + z * lands)
		cards.send({
			...card,
			at: [pieces.at[0] + x * ahead, pieces.at[1] + y * ahead, pieces.at[2] + z * ahead],
			cools: isSpark ? 3.4 : 0,
			fall: FALL,
			floor: isSpark || floor === NOWHERE ? floor : floor + pieces.size * 0.3,
			life,
			near: 0.1,
			rate: isSpark ? 10 : 12,
			tint: tintOf(pieces),
			traits: isSpark ? ['tumble'] : ['tumble', 'still'],
			turn: isSpark ? 0 : turn,
			velocity: [x, y, z]
		})
	})
}

export type MarkOptions = {
	readonly at: Vec3
	readonly clip: Clip
	readonly life: number
	readonly size: number
	readonly tint?: number
	readonly way: Vec3
}

// What stays on the floor for a while.
export function stain(cards: Cards, spot: Spot, mark: MarkOptions) {
	if (!spot.hasFloor) return
	const at = [mark.at[0], spot.y, mark.at[2]] as const
	const card = cards.card('floor', mark.clip, 'floor', at, mark.size, 'mark')
	cards.send({
		...card,
		along: [mark.way[0], 0, mark.way[2]],
		life: mark.life,
		near: 0.05,
		rate: card.frames / mark.life,
		tint: tintOf(mark),
		traits: ['still', 'stain', 'hold'],
		turn: mark.clip === 'scuff' ? 0 : cards.random() * 6
	})
}

export type PuffOptions = {
	readonly at: Vec3
	readonly size: number
	readonly stuff?: Stuff
	readonly tint?: number
	readonly x: number
	readonly z: number
}

// A small rolling puff, for feet: round, never spikes.
export function puff(cards: Cards, spot: Spot, one: PuffOptions) {
	if (!spot.hasFloor) return
	const at = [one.at[0], spot.y + one.size * 0.5, one.at[2]] as const
	const card = cards.card('mid', 'soot', 'face', at, one.size, one.stuff ?? 'dust')
	const turn = (cards.random() - 0.5) * 0.8
	cards.send({
		...card,
		drag: 4,
		first: Number.increment(card.first),
		frames: Number.decrement(card.frames),
		near: -0.06,
		tint: tintOf(one),
		traits: ['quick'],
		turn,
		velocity: [one.x * 0.7, 0.12, one.z * 0.7],
		wind: 0.25
	})
}

// A step or a blade into water, with its ring and a wet patch.
export function splash(cards: Cards, stroke: Stroke, size: number) {
	const at = [stroke.at[0], stroke.spot.y, stroke.at[2]] as const
	const along = [stroke.way[0], 0, stroke.way[2]] as const
	const drops = cards.card('mid', 'splash', 'stand', at, 0.42 * size, 'water')
	cards.send({...drops, along, tint: floorTint(1.6), traits: ['quick']})
	const ring = cards.card('floor', 'ring', 'floor', at, 0.55 * size, 'water')
	cards.send({...ring, grow: 1.6, tint: floorTint(1.8)})
	stain(cards, stroke.spot, {at, clip: 'wet', life: 4.5, size: 0.34 * size, way: along})
}
