// Deterministic radial blueprint of Signal's multi-biome world:
// Elevated Sanctuary Hub (0, 0) + four 260-300 m radial biome wings, anchor pads, trails, bridges, waterfalls, rings and encounters.
import {Array, HashSet, Number, Option, Schema, Struct, pipe} from 'effect'

import {exactCos, exactHypot, exactSin} from './exact.ts'
import {ironRing} from './land.ts'
import type {Encounter, IronRing, SpawnPoint} from './land.ts'
import {clamp, larger, lerp, smaller, smooth} from './math.ts'
import type {Vec3} from './math.ts'
import {Biome, fbm2, hash2i, noise2, ridge2, sampleClimate, sampleHexColumn, terrace} from './world-climate.ts'
import type {BiomeId} from './world-climate.ts'

export const HUB_Y = 18
export const LAGOON_WATER_Y = 3.2
export const EMBER_WATER_Y = 6.5
export const SEA_WATER_Y = 0
export const WORLD_RADIUS = 370

export const WingId = Schema.Literals(['basalt', 'ember', 'hub', 'lagoon', 'ochre'])
export const PadKind = Schema.Literals(['arena', 'bridge', 'hero', 'hub'])

export type Landmark = {
	readonly biome: BiomeId
	readonly id: typeof WingId.Type
	readonly index: number
	readonly label: string
	readonly padRadius: number
	readonly sightline: Vec3
	readonly unlockRadius: number
	readonly warp: SpawnPoint
}

export type AnchorPad = {
	readonly biome: BiomeId
	readonly id: string
	readonly kind: typeof PadKind.Type
	readonly radius: number
	readonly rimWidth: number
	readonly x: number
	readonly y: number
	readonly z: number
}

export type Waterfall = {
	readonly biome: BiomeId
	readonly bottomY: number
	readonly nx: number
	readonly nz: number
	readonly topY: number
	readonly width: number
	readonly x: number
	readonly z: number
}

export type WaterBasin = {
	readonly biome: BiomeId
	readonly id: string
	readonly rx: number
	readonly rz: number
	readonly x: number
	readonly y: number
	readonly z: number
}

export type StretchZone = {
	readonly biome: BiomeId
	readonly center: readonly [number, number]
	readonly id: string
	readonly neighbors: readonly string[]
	readonly owner: number
	readonly x0: number
	readonly x1: number
	readonly z0: number
	readonly z1: number
}

export const STRETCH_ZONES: readonly StretchZone[] = [
	{
		biome: Biome.Hub,
		center: [0, 0],
		id: 'hub',
		neighbors: ['east-1', 'south-1', 'west-1', 'north-1'],
		owner: 0,
		x0: -60,
		x1: 60,
		z0: -60,
		z1: 60
	},
	{
		biome: Biome.Lagoon,
		center: [110, 0],
		id: 'east-1',
		neighbors: ['hub', 'east-2'],
		owner: 1,
		x0: 54,
		x1: 168,
		z0: -68,
		z1: 68
	},
	{
		biome: Biome.Lagoon,
		center: [228, 0],
		id: 'east-2',
		neighbors: ['east-1'],
		owner: 2,
		x0: 162,
		x1: 296,
		z0: -72,
		z1: 72
	},
	{
		biome: Biome.Ochre,
		center: [0, 118],
		id: 'south-1',
		neighbors: ['hub', 'south-2'],
		owner: 3,
		x0: -68,
		x1: 68,
		z0: 54,
		z1: 184
	},
	{
		biome: Biome.Ochre,
		center: [0, 244],
		id: 'south-2',
		neighbors: ['south-1'],
		owner: 4,
		x0: -72,
		x1: 72,
		z0: 178,
		z1: 314
	},
	{
		biome: Biome.Ember,
		center: [-110, 0],
		id: 'west-1',
		neighbors: ['hub', 'west-2'],
		owner: 5,
		x0: -168,
		x1: -54,
		z0: -68,
		z1: 68
	},
	{
		biome: Biome.Ember,
		center: [-228, 0],
		id: 'west-2',
		neighbors: ['west-1'],
		owner: 6,
		x0: -296,
		x1: -162,
		z0: -72,
		z1: 72
	},
	{
		biome: Biome.Basalt,
		center: [0, -120],
		id: 'north-1',
		neighbors: ['hub', 'north-2'],
		owner: 7,
		x0: -68,
		x1: 68,
		z0: -188,
		z1: -54
	},
	{
		biome: Biome.Basalt,
		center: [0, -256],
		id: 'north-2',
		neighbors: ['north-1'],
		owner: 8,
		x0: -76,
		x1: 76,
		z0: -334,
		z1: -182
	}
]

export const STRETCH_OWNERS: readonly string[] = Array.map(STRETCH_ZONES, Struct.get('id'))

export const LANDMARKS: readonly Landmark[] = [
	{
		biome: Biome.Hub,
		id: 'hub',
		index: 0,
		label: 'SANCTUARY',
		padRadius: 16,
		sightline: [0, HUB_Y + 4, 0],
		unlockRadius: 24,
		warp: {x: 0, y: HUB_Y, yaw: Math.PI * 0.5, z: 0}
	},
	{
		biome: Biome.Lagoon,
		id: 'lagoon',
		index: 1,
		label: 'LAGOON',
		padRadius: 15,
		sightline: [248, 22, 0],
		unlockRadius: 28,
		warp: {x: 214, y: 5.5, yaw: Math.PI * 0.5, z: 0}
	},
	{
		biome: Biome.Ochre,
		id: 'ochre',
		index: 2,
		label: 'OCHRE',
		padRadius: 17,
		sightline: [0, 32, 260],
		unlockRadius: 28,
		warp: {x: 0, y: 16, yaw: 0, z: 234}
	},
	{
		biome: Biome.Ember,
		id: 'ember',
		index: 3,
		label: 'EMBER',
		padRadius: 16,
		sightline: [-246, 36, 0],
		unlockRadius: 28,
		warp: {x: -222, y: 20, yaw: -Math.PI * 0.5, z: 0}
	},
	{
		biome: Biome.Basalt,
		id: 'basalt',
		index: 4,
		label: 'SANCTUM',
		padRadius: 20,
		sightline: [0, 28, -284],
		unlockRadius: 30,
		warp: {x: 0, y: 11.5, yaw: Math.PI, z: -248}
	}
]

export const ANCHOR_PADS: readonly AnchorPad[] = [
	{biome: Biome.Hub, id: 'hub-court', kind: 'hub', radius: 22, rimWidth: 6, x: 0, y: HUB_Y, z: 0},
	{biome: Biome.Lagoon, id: 'lagoon-entry', kind: 'arena', radius: 11, rimWidth: 5, x: 92, y: 6, z: 5},
	{biome: Biome.Lagoon, id: 'lagoon-bridge-west', kind: 'bridge', radius: 6, rimWidth: 3, x: 111, y: 6, z: 5},
	{biome: Biome.Lagoon, id: 'lagoon-bridge-east', kind: 'bridge', radius: 6, rimWidth: 3, x: 170, y: 6, z: 5},
	{biome: Biome.Lagoon, id: 'lagoon-sanctuary', kind: 'arena', radius: 15, rimWidth: 6, x: 226, y: 5.5, z: 0},
	{biome: Biome.Lagoon, id: 'lagoon-prism', kind: 'hero', radius: 8, rimWidth: 4, x: 249, y: 7, z: 0},
	{biome: Biome.Ochre, id: 'ochre-overlook', kind: 'arena', radius: 11, rimWidth: 5, x: -6, y: 14, z: 96},
	{biome: Biome.Ochre, id: 'ochre-viaduct-north', kind: 'bridge', radius: 6, rimWidth: 3, x: 0, y: 14, z: 117},
	{biome: Biome.Ochre, id: 'ochre-viaduct-south', kind: 'bridge', radius: 6, rimWidth: 3, x: 0, y: 14, z: 200},
	{biome: Biome.Ochre, id: 'ochre-amphitheater', kind: 'hero', radius: 17, rimWidth: 6, x: 0, y: 16, z: 250},
	{biome: Biome.Ember, id: 'ember-bridge-east', kind: 'bridge', radius: 6, rimWidth: 3, x: -97, y: 13.5, z: -5},
	{biome: Biome.Ember, id: 'ember-bridge-west', kind: 'bridge', radius: 6, rimWidth: 3, x: -133, y: 13.5, z: -5},
	{biome: Biome.Ember, id: 'ember-courtyard', kind: 'arena', radius: 12, rimWidth: 5, x: -166, y: 15, z: -4},
	{biome: Biome.Ember, id: 'ember-sanctum', kind: 'hero', radius: 16, rimWidth: 6, x: -238, y: 20, z: 0},
	{biome: Biome.Basalt, id: 'basalt-overlook', kind: 'arena', radius: 10, rimWidth: 4, x: 10, y: 12, z: -98},
	{biome: Biome.Basalt, id: 'basalt-causeway-south', kind: 'bridge', radius: 6, rimWidth: 3, x: 4, y: 10, z: -124},
	{biome: Biome.Basalt, id: 'basalt-causeway-north', kind: 'bridge', radius: 6, rimWidth: 3, x: 0, y: 10, z: -186},
	{biome: Biome.Basalt, id: 'basalt-boss-arena', kind: 'hero', radius: 21, rimWidth: 5, x: 0, y: 11.5, z: -268}
]

export const WATER_BASINS: readonly WaterBasin[] = [
	{biome: Biome.Lagoon, id: 'lagoon-basin', rx: 64, rz: 44, x: 158, y: LAGOON_WATER_Y, z: -2},
	{biome: Biome.Ember, id: 'ember-stream', rx: 20, rz: 46, x: -115, y: EMBER_WATER_Y, z: -6}
]

export const WATERFALLS: readonly Waterfall[] = [
	{biome: Biome.Lagoon, bottomY: LAGOON_WATER_Y, nx: 0, nz: 1, topY: 32, width: 13, x: 210, z: -38},
	{biome: Biome.Lagoon, bottomY: LAGOON_WATER_Y, nx: -0.6, nz: 0.8, topY: 26, width: 7, x: 142, z: -36},
	{biome: Biome.Ember, bottomY: EMBER_WATER_Y, nx: 0, nz: 1, topY: 23, width: 7, x: -115, z: -36},
	{biome: Biome.Basalt, bottomY: SEA_WATER_Y, nx: -0.82, nz: -0.57, topY: 11.4, width: 14, x: -19.5, z: -278},
	{biome: Biome.Basalt, bottomY: SEA_WATER_Y, nx: 0.82, nz: -0.57, topY: 11.4, width: 14, x: 19.5, z: -278},
	{biome: Biome.Basalt, bottomY: SEA_WATER_Y, nx: -0.95, nz: 0.31, topY: 11.4, width: 10, x: -21, z: -261},
	{biome: Biome.Basalt, bottomY: SEA_WATER_Y, nx: 0.95, nz: 0.31, topY: 11.4, width: 10, x: 21, z: -261}
]

export const WORLD_ENCOUNTERS: readonly Encounter[] = [
	{at: {x: 92, y: 6, yaw: -Math.PI * 0.5, z: 5}, kind: 0, radius: 8.5, sand: false, stays: true},
	{at: {x: 226, y: 5.5, yaw: -Math.PI * 0.5, z: 0}, kind: 1, radius: 10.5, sand: false, stays: true},
	{at: {x: -6, y: 14, yaw: Math.PI, z: 96}, kind: 2, radius: 9, sand: false, stays: true},
	{at: {x: 0, y: 16, yaw: Math.PI, z: 250}, kind: 2, radius: 11.5, sand: false, stays: true},
	{at: {x: -166, y: 15, yaw: Math.PI * 0.5, z: -4}, kind: 3, radius: 10, sand: false, stays: true},
	{at: {x: -238, y: 20, yaw: Math.PI * 0.5, z: 0}, kind: 3, radius: 11, sand: false, stays: true},
	{at: {x: 0, y: 11.5, yaw: 0, z: -272}, kind: 4, radius: 16, sand: false, stays: false}
]

function eastTrailZ(x: number) {
	if (x <= 32) return 0
	if (Number.between(x, {maximum: 176, minimum: 106})) return 5
	if (x >= 205) return lerp(5, 0, smooth(x, 205, 222))
	return 5 * smooth(x, 32, 82)
}

function eastTrailY(x: number) {
	if (x <= 24) return HUB_Y
	if (x <= 84) return lerp(HUB_Y, 6, smooth(x, 24, 84))
	if (x <= 180) return 6
	if (x <= 212) return lerp(6, 5.5, smooth(x, 180, 212))
	if (x <= 240) return 5.5
	return lerp(5.5, 7, smooth(x, 240, 246))
}

function southTrailX(z: number) {
	if (z <= 28) return 0
	if (z <= 96) return -6 * smooth(z, 28, 86)
	if (z <= 116) return lerp(-6, 0, smooth(z, 96, 114))
	return 0
}

function southTrailY(z: number) {
	if (z <= 24) return HUB_Y
	if (z <= 82) return lerp(HUB_Y, 14, smooth(z, 24, 82))
	if (z <= 204) return 14
	if (z <= 236) return lerp(14, 16, smooth(z, 204, 236))
	return 16
}

function westTrailZ(x: number) {
	const d = -x
	if (d <= 28) return 0
	if (d <= 95) return -5 * smooth(d, 28, 82)
	if (d <= 176) return -5 + smooth(d, 134, 164)
	return lerp(-4, 0, smooth(d, 176, 224))
}

function westTrailY(x: number) {
	const d = -x
	if (d <= 24) return HUB_Y
	if (d <= 88) return lerp(HUB_Y, 13.5, smooth(d, 24, 88))
	if (d <= 136) return 13.5
	if (d <= 156) return lerp(13.5, 15, smooth(d, 136, 156))
	if (d <= 178) return 15
	if (d <= 224) return lerp(15, 20, smooth(d, 178, 224))
	return 20
}

function northTrailX(z: number) {
	const d = -z
	if (d <= 28) return 0
	if (d <= 96) return 10 * smooth(d, 28, 86)
	if (d <= 126) return lerp(10, 4, smooth(d, 96, 124))
	if (d <= 186) return lerp(4, 0, smooth(d, 126, 186))
	return 0
}

function northTrailY(z: number) {
	const d = -z
	if (d <= 24) return HUB_Y
	if (d <= 88) return lerp(HUB_Y, 12, smooth(d, 24, 88))
	if (d <= 124) return lerp(12, 10, smooth(d, 96, 124))
	if (d <= 188) return 10
	if (d <= 246) return lerp(10, 11.5, smooth(d, 188, 246))
	return 11.5
}

function trailWeight(options: {
	readonly along: number
	readonly dist: number
	readonly end: number
	readonly fade: number
	readonly halfW: number
	readonly rimW: number
	readonly start: number
}) {
	return (
		(1 - smooth(options.dist, options.halfW, options.rimW)) *
		smooth(options.along, options.start, options.start + options.fade) *
		(1 - smooth(options.along, options.end - options.fade, options.end))
	)
}

// Secondary perimeter cliff trails on each wing so exploration has loops and grapple shortcuts.
function perimeterTrail(x: number, z: number) {
	if (Number.between(x, {maximum: 236, minimum: 96}) && Number.between(z, {maximum: 34, minimum: 14})) {
		return {
			w: trailWeight({
				along: x,
				dist: Math.abs(z - (24 + 3 * exactSin((x - 100) * 0.04))),
				end: 236,
				fade: 14,
				halfW: 3.6,
				rimW: 8,
				start: 96
			}),
			y: lerp(10.6, 8.2, smooth(x, 175, 228))
		}
	}
	if (Number.between(z, {maximum: 234, minimum: 106}) && Number.between(x, {maximum: 34, minimum: 14})) {
		return {
			w: trailWeight({
				along: z,
				dist: Math.abs(x - (22 + 2.5 * exactSin((z - 106) * 0.045))),
				end: 234,
				fade: 14,
				halfW: 3.6,
				rimW: 8,
				start: 106
			}),
			y: lerp(17.5, 18.2, smooth(z, 118, 215))
		}
	}
	if (Number.between(x, {maximum: -88, minimum: -226}) && Number.between(z, {maximum: 30, minimum: 12})) {
		return {
			w: trailWeight({
				along: -x,
				dist: Math.abs(z - (20 + 2 * exactCos((-x - 90) * 0.04))),
				end: 226,
				fade: 12,
				halfW: 3.6,
				rimW: 7.6,
				start: 88
			}),
			y: lerp(18.2, 19.6, smooth(-x, 100, 210))
		}
	}
	if (Number.between(z, {maximum: -112, minimum: -240}) && Number.between(x, {maximum: -12, minimum: -30})) {
		return {
			w: trailWeight({
				along: -z,
				dist: Math.abs(x - (-19 - 2 * exactSin((-z - 112) * 0.045))),
				end: 240,
				fade: 12,
				halfW: 3.6,
				rimW: 7.6,
				start: 112
			}),
			y: lerp(13.5, 12.2, smooth(-z, 124, 228))
		}
	}
	return {w: 0, y: 0}
}

export function waterHeightAt(x: number, z: number) {
	const state = {y: SEA_WATER_Y}
	for (const basin of WATER_BASINS) {
		const nx = (x - basin.x) / basin.rx
		const nz = (z - basin.z) / basin.rz
		if (nx * nx + nz * nz <= 1.04) state.y = larger(state.y, basin.y)
	}
	return state.y
}

function wildTerrainHeight(x: number, z: number) {
	const climate = sampleClimate(x, z)
	const r = exactHypot(x, z)
	const n1 = fbm2(x * 0.011, z * 0.011, 11, 4)
	const n2 = fbm2(x * 0.032, z * 0.032, 37, 3)
	const ridge = ridge2(x * 0.015, z * 0.015, 73)
	const cellJitter = hash2i(climate.cellId, 7, 13) - 0.5

	const hHub = HUB_Y - 3 + n1 * 3.5 + n2 * 1.2

	// East: Sunlit Lagoon Cove — tall terraced limestone cliffs framing a deep cove bowl
	const coveDist = exactHypot((x - 158) / 62, (z + 2) / 42)
	const hLagoonRaw = 0.8 + smooth(coveDist, 0.72, 1.32) * (24 + 14 * ridge + 7 * n1 + cellJitter * 4) + n2 * 1.4
	const hLagoon = coveDist < 0.78 ? hLagoonRaw : lerp(hLagoonRaw, terrace(hLagoonRaw, 4.2, 0.42), 0.72)

	// South: Ochre Strata Canyon — deep gorge with high stratified canyon mesas on both sides
	const hOchreRaw = 3.2 + smooth(Math.abs(x), 16, 46) * (28 + 18 * ridge + 10 * n1 + cellJitter * 5) + n2 * 1.6
	const hOchre = lerp(hOchreRaw, terrace(hOchreRaw, 3.6, 0.34), 0.82)

	// West: Ember Shrine Valley — sheltered terraced dark-granite valley walls & stream ravine
	const streamCut = (1 - smooth(Math.abs(x + 115), 8, 22)) * (1 - smooth(Math.abs(z + 6), 30, 48))
	const hEmberRaw =
		13.5 + smooth(Math.abs(z + 3), 18, 48) * (20 + 12 * ridge + 7 * n1 + cellJitter * 4) - streamCut * 10.5 + n2 * 1.3
	const hEmber = lerp(hEmberRaw, terrace(hEmberRaw, 3.2, 0.45), 0.65)

	// North: Basalt Sea Sanctum — coastal hexagonal basalt columns flanking an open sea strait beneath the causeway
	const hex = sampleHexColumn(x, z)
	const colRand = hash2i(hex.id, 19, 23)
	const flankRise = smooth(Math.abs(x - 2), 9, 24) * (1 - smooth(Math.abs(x - 2), 40, 72))
	const straitZone = smooth(-z, 118, 130) * (1 - smooth(-z, 182, 196))
	const northCoast = (1 - smooth(exactHypot(x * 0.9, z + 170), 42, 130)) * (1 - straitZone * (1 - flankRise))
	const rawCol = -2.6 + northCoast * (14 + 13 * colRand + 7 * ridge) - smooth(-z, 120, 175) * (1 - northCoast) * 4
	const steppedCol = Number.round(rawCol / 1.8, 0) * 1.8 + (hex.dist > 0.86 ? -0.45 : 0)
	const hBasalt = lerp(rawCol, steppedCol, 0.78)

	const blended =
		climate.wHub * hHub +
		climate.wLagoon * hLagoon +
		climate.wOchre * hOchre +
		climate.wEmber * hEmber +
		climate.wBasalt * hBasalt

	return lerp(blended, -4.5, smooth(r, 295, WORLD_RADIUS))
}

function corridorBand(options: {
	readonly along: number
	readonly dist: number
	readonly end: number
	readonly gapEnd: number
	readonly gapStart: number
	readonly halfW: number
	readonly y: number
}) {
	const gap =
		smooth(options.along, options.gapStart, options.gapStart + 7) *
		(1 - smooth(options.along, options.gapEnd - 7, options.gapEnd))
	return {
		w:
			(1 - smooth(options.dist, options.halfW, 10.5)) *
			(1 - gap) *
			(1 - smooth(options.along, options.end - 8, options.end)),
		y: options.y
	}
}

function corridorInfluence(x: number, z: number) {
	if (Number.between(x, {maximum: 258, minimum: 20}) && Math.abs(z) < 28) {
		return corridorBand({
			along: x,
			dist: Math.abs(z - eastTrailZ(x)),
			end: 258,
			gapEnd: 170,
			gapStart: 110,
			halfW: 4.2,
			y: eastTrailY(x)
		})
	}
	if (Number.between(z, {maximum: 268, minimum: 20}) && Math.abs(x) < 28) {
		return corridorBand({
			along: z,
			dist: Math.abs(x - southTrailX(z)),
			end: 268,
			gapEnd: 201,
			gapStart: 116,
			halfW: 4.4,
			y: southTrailY(z)
		})
	}
	if (Number.between(x, {maximum: -20, minimum: -256}) && Math.abs(z) < 28) {
		return corridorBand({
			along: -x,
			dist: Math.abs(z - westTrailZ(x)),
			end: 256,
			gapEnd: 135,
			gapStart: 96,
			halfW: 4.2,
			y: westTrailY(x)
		})
	}
	if (Number.between(z, {maximum: -20, minimum: -292}) && Math.abs(x) < 30) {
		return corridorBand({
			along: -z,
			dist: Math.abs(x - northTrailX(z)),
			end: 292,
			gapEnd: 188,
			gapStart: 123,
			halfW: 4.4,
			y: northTrailY(z)
		})
	}
	return {w: 0, y: 0}
}

export function sampleTerrainHeight(x: number, z: number) {
	const base = {h: wildTerrainHeight(x, z)}

	const main = corridorInfluence(x, z)
	if (main.w > 0) base.h = lerp(base.h, main.y, main.w)

	const rim = perimeterTrail(x, z)
	if (rim.w > 0) base.h = lerp(base.h, rim.y, rim.w)

	for (const pad of ANCHOR_PADS) {
		const d = exactHypot(x - pad.x, z - pad.z)
		if (d < pad.radius + pad.rimWidth) {
			base.h = lerp(base.h, pad.y, 1 - smooth(d, pad.radius, pad.radius + pad.rimWidth))
		}
	}

	// Lagoon waterfall cliff backwall
	const wfDist = exactHypot((x - 210) / 22, (z + 46) / 14)
	if (wfDist < 1.35) {
		base.h = larger(base.h, lerp(base.h, 33 + noise2(x * 0.08, z * 0.08, 41) * 1.4, 1 - smooth(wfDist, 0.65, 1.35)))
	}

	// Ember waterfall cliff backwall
	const emfDist = exactHypot((x + 115) / 16, (z + 44) / 12)
	if (emfDist < 1.35) {
		base.h = larger(base.h, lerp(base.h, 24 + noise2(x * 0.09, z * 0.09, 67) * 1.2, 1 - smooth(emfDist, 0.65, 1.35)))
	}

	// Basalt Sea Sanctum boss arena rim drops steeply into the ocean outside r = 21 m (approach at z > -250 stays open)
	const bossDist = exactHypot(x, z + 268)
	if (Number.between(bossDist, {maximum: 34, minimum: 21}) && (z < -250 || Math.abs(x) > 7.5)) {
		base.h = lerp(base.h, -1.6, smooth(bossDist, 21.2, 24.5) * (1 - smooth(bossDist, 26, 34)))
	}

	return base.h
}

function ringAt(ax: number, az: number, tx: number, tz: number, lift: number) {
	const ty = sampleTerrainHeight(tx, tz)
	return ironRing([ax, ty + lift, az], [tx, ty, tz])
}

// Twelve verified grapple-ring shortcuts (3 per wing): each ring sits on a ledge rim facing a clear trail approach.
export const WORLD_RINGS: readonly IronRing[] = [
	// East: Sunlit Lagoon Cove — climb from lagoon terrace & bridge ends onto southern cliff trail, and zip back to sanctuary
	ringAt(105, 18, 108, 23.5, 0.4),
	ringAt(174, 18.5, 174, 24.2, 0.4),
	ringAt(214, 14.5, 222, 8.5, 1.6),
	// South: Ochre Strata Canyon — swing from overlook & viaduct bastion onto the east canyon rim and back
	ringAt(15, 114, 21.5, 116, 0.5),
	ringAt(15, 158, 22.5, 160, 0.5),
	ringAt(14, 206, 20.5, 210, 0.5),
	// West: Ember Shrine Valley — grapple up onto the northern lantern cliff path across the ravine
	ringAt(-95, 14, -98, 20, 0.5),
	ringAt(-140, 14.5, -144, 20.5, 0.5),
	ringAt(-196, 14.5, -200, 20.5, 0.5),
	// North: Basalt Sea Sanctum — hop onto the western sea-cliff basalt trail and vault onto the boss arena
	ringAt(-14, -140, -19, -140, 0.5),
	ringAt(-14, -180, -19, -180, 0.5),
	ringAt(-6, -242, -6, -252, 1.4)
]

export function isWalkableRoute(x: number, z: number) {
	if (exactHypot(x, z) <= 23) return true
	if (corridorInfluence(x, z).w > 0.35) return true
	if (perimeterTrail(x, z).w > 0.35) return true
	return Array.some(ANCHOR_PADS, pad => exactHypot(x - pad.x, z - pad.z) <= Number.increment(pad.radius))
}

export function safeRoutePoint(x: number, z: number) {
	if (exactHypot(x, z) < 28) return {x: 0, y: HUB_Y, yaw: Math.PI * 0.5, z: 0} satisfies SpawnPoint
	if (Math.abs(x) >= Math.abs(z)) {
		if (x >= 0) {
			const cx = clamp(x, 26, 244)
			return {x: cx, y: eastTrailY(cx), yaw: Math.PI * 0.5, z: eastTrailZ(cx)} satisfies SpawnPoint
		}
		const cx = clamp(x, -242, -26)
		return {x: cx, y: westTrailY(cx), yaw: -Math.PI * 0.5, z: westTrailZ(cx)} satisfies SpawnPoint
	}
	if (z >= 0) {
		const cz = clamp(z, 26, 252)
		return {x: southTrailX(cz), y: southTrailY(cz), yaw: 0, z: cz} satisfies SpawnPoint
	}
	const cz = clamp(z, -270, -26)
	return {x: northTrailX(cz), y: northTrailY(cz), yaw: Math.PI, z: cz} satisfies SpawnPoint
}

export function zoneContains(zone: StretchZone, x: number, z: number) {
	return (
		Number.between(x, {maximum: zone.x1, minimum: zone.x0}) && Number.between(z, {maximum: zone.z1, minimum: zone.z0})
	)
}

export function selectActiveStretches(x: number, z: number, limit = 4) {
	const scored = Array.sortWith(
		STRETCH_ZONES,
		zone => {
			const dx = larger(0, larger(zone.x0 - x, x - zone.x1))
			const dz = larger(0, larger(zone.z0 - z, z - zone.z1))
			return (
				(zoneContains(zone, x, z) ? -1000 : 0) +
				exactHypot(dx, dz) * 10 +
				exactHypot(x - zone.center[0], z - zone.center[1]) * 0.01
			)
		},
		Number.Order
	)
	const allowed = pipe(
		Array.findFirst(STRETCH_ZONES, zone => zoneContains(zone, x, z)),
		Option.orElse(() => Array.head(scored)),
		Option.match({onNone: () => Array.empty<string>(), onSome: zone => [zone.id, ...zone.neighbors]}),
		HashSet.fromIterable
	)
	return pipe(
		scored,
		Array.filter(zone => HashSet.has(allowed, zone.id) || exactHypot(x - zone.center[0], z - zone.center[1]) < 95),
		Array.map(Struct.get('id')),
		Array.take(smaller(limit, 4))
	)
}
