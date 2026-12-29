// Deterministic multi-biome world implementing Signal's Land contract identically on server and browser.
import {Array, Function, HashSet, MutableHashMap, Number, Option, Predicate, pipe} from 'effect'

import {exactHypot} from './exact.ts'
import {STEP_HEIGHT} from './land.ts'
import type {Encounter, Land, LandStart} from './land.ts'
import {forRange} from './math.ts'
import type {Solid} from './solid.ts'
import type {Vec} from './vector.ts'
import {
	HUB_Y,
	LANDMARKS,
	WORLD_ENCOUNTERS,
	WORLD_RADIUS,
	WORLD_RINGS,
	isWalkableRoute,
	safeRoutePoint,
	sampleTerrainHeight,
	waterHeightAt
} from './world-layout.ts'
import {deckHeightAt, deckOver, deckRoofAt, deckTop, worldArchitecture} from './world-structures.ts'

const CELL_SIDE = 6
// Terrain mesh triangle grid spacing in metres: ground(x, z) interpolates this exact diagonal so feet match triangles to 0 cm.
export const GRID_STEP = 2.5

function cellKey(i: number, j: number) {
	return (i + 4096) * 8192 + j + 4096
}

// Interpolates the exact triangle diagonal rendered by world-builder.ts (diagonal splits each 1.5 m cell along a + b < 1).
export function quantizedTerrainHeight(x: number, z: number) {
	const u = x / GRID_STEP
	const v = z / GRID_STEP
	const i = Math.floor(u)
	const j = Math.floor(v)
	const a = u - i
	const b = v - j
	const x0 = i * GRID_STEP
	const z0 = j * GRID_STEP
	const x1 = x0 + GRID_STEP
	const z1 = z0 + GRID_STEP
	const h10 = sampleTerrainHeight(x1, z0)
	const h01 = sampleTerrainHeight(x0, z1)
	if (a + b < 1) {
		const h00 = sampleTerrainHeight(x0, z0)
		return h00 + (h10 - h00) * a + (h01 - h00) * b
	}
	const h11 = sampleTerrainHeight(x1, z1)
	return h11 + (h01 - h11) * (1 - a) + (h10 - h11) * (1 - b)
}

function worldGround(x: number, z: number) {
	if (exactHypot(x, z) > WORLD_RADIUS + 40) return -10
	return quantizedTerrainHeight(x, z)
}

function worldSlick(x: number, z: number, y: number) {
	if (Array.some(worldArchitecture().decks, deck => deckOver(deck, x, z) && Math.abs(deckTop(deck, x, z) - y) < 0.25)) {
		return false
	}
	if (isWalkableRoute(x, z)) return false
	const gx = quantizedTerrainHeight(x + 0.4, z) - quantizedTerrainHeight(x - 0.4, z)
	const gz = quantizedTerrainHeight(x, z + 0.4) - quantizedTerrainHeight(x, z - 0.4)
	return exactHypot(gx, gz) / 0.8 > 0.92
}

export class World implements Land {
	readonly start: LandStart = {
		foe: {x: 92, y: 6, yaw: -Math.PI * 0.5, z: 5},
		hero: {x: 0, y: HUB_Y, yaw: Math.PI * 0.5, z: 0}
	}
	readonly rings = WORLD_RINGS
	readonly encounters: readonly Encounter[] = WORLD_ENCOUNTERS
	readonly landmarks = LANDMARKS
	private readonly cells = MutableHashMap.empty<number, Solid[]>()

	constructor() {
		for (const solid of worldArchitecture().solids) {
			forRange(Math.floor(solid.x0 / CELL_SIDE), Number.increment(Math.floor(solid.x1 / CELL_SIDE)), i => {
				forRange(Math.floor(solid.z0 / CELL_SIDE), Number.increment(Math.floor(solid.z1 / CELL_SIDE)), j => {
					const id = cellKey(i, j)
					const bin = pipe(
						this.cells,
						MutableHashMap.get(id),
						Option.getOrElse(() => {
							const created = Array.empty<Solid>()
							MutableHashMap.set(this.cells, id, created)
							return created
						})
					)
					bin[bin.length] = solid
				})
			})
		}
	}

	readonly tick: Land['tick'] = Function.constVoid
	readonly sweep: Land['sweep'] = Function.constVoid
	readonly ride: Land['ride'] = Function.constFalse
	readonly ground: Land['ground'] = worldGround
	readonly water: Land['water'] = waterHeightAt
	readonly roof: Land['roof'] = deckRoofAt
	readonly slick: Land['slick'] = worldSlick

	private solidFloor(x: number, z: number, ceiling: number, current: number) {
		const cell = Option.getOrUndefined(
			MutableHashMap.get(this.cells, cellKey(Math.floor(x / CELL_SIDE), Math.floor(z / CELL_SIDE)))
		)
		if (Predicate.isUndefined(cell)) return current
		return Array.reduce(cell, current, (best, solid) =>
			solid.stand && solid.y1 > best && (solid.y1 <= ceiling || ceiling > 1e8) && solid.covers(x, z) ? solid.y1 : best
		)
	}

	floor(x: number, z: number, y: number) {
		if (exactHypot(x, z) > WORLD_RADIUS + 10) return -Infinity
		const ceiling = y + STEP_HEIGHT
		const bare = quantizedTerrainHeight(x, z)
		const deck = deckHeightAt(x, z, ceiling)
		if (deck === Infinity && ceiling < 1e8) return Infinity
		const unlimited = ceiling > 1e8
		const base = bare <= ceiling || unlimited ? bare : -Infinity
		const withDeck = deck > base && (deck <= ceiling || unlimited) ? deck : base
		const best = this.solidFloor(x, z, ceiling, withDeck)
		if (unlimited) return best
		return best === -Infinity && bare > ceiling ? Infinity : best
	}

	near(x: number, z: number, radius: number) {
		const i0 = Math.floor((x - radius) / CELL_SIDE)
		const i1 = Math.floor((x + radius) / CELL_SIDE)
		const j0 = Math.floor((z - radius) / CELL_SIDE)
		const j1 = Math.floor((z + radius) / CELL_SIDE)
		return pipe(
			Array.range(i0, i1),
			Array.flatMap(i =>
				Array.flatMap(Array.range(j0, j1), j =>
					pipe(
						this.cells,
						MutableHashMap.get(cellKey(i, j)),
						Option.getOrElse(() => Array.empty<Solid>())
					)
				)
			),
			Array.filter(solid => exactHypot(solid.centre.x - x, solid.centre.z - z) < solid.far + radius),
			HashSet.fromIterable,
			Array.fromIterable
		)
	}

	back(at: Vec) {
		const safe = safeRoutePoint(at.x, at.z)
		const y = this.floor(safe.x, safe.z, 1e9)
		if (y > this.water(safe.x, safe.z) + 0.3) {
			at.put(safe.x, y, safe.z)
			return true
		}
		at.put(0, HUB_Y, 0)
		return true
	}
}
