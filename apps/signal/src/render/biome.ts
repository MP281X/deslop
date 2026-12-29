// Biome-parameterized world material palettes with smooth road transitions and hour/rain adaptation.
import {Array, Function, Number, Option, pipe} from 'effect'

import {clamp, forRange, lerp, smooth} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// Four stylized biomes along the road: sunlit cove/town, sunlit grove/lagoon, twilight shrine/walls, sandstone canyon/basalt coast.
const BIOME_STOPS: readonly [BiomeStop, BiomeStop, BiomeStop, BiomeStop] = [
	{
		at: 105,
		palette: {
			aoStrength: 0.72,
			bounce: [0.24, 0.19, 0.17],
			dark: [0.34, 0.29, 0.48],
			foam: [0.92, 0.96, 0.92],
			foamReach: 0.62,
			foliage: [0.92, 0.62, 0.24],
			foliageGlow: 0.62,
			ink: [0.082, 0.064, 0.118],
			inkCrisp: 0.88,
			lit: [1.05, 0.99, 0.9],
			mid: [0.68, 0.72, 0.88],
			midBias: 0.12,
			mist: [0.89, 0.83, 0.77],
			mistBase: 0,
			mistDensity: 0.5,
			reflectWeight: 0.42,
			sunWarmth: 0.28,
			waterClarity: 1.65,
			waterHigh: [0.22, 0.75, 0.72],
			waterLow: [0.02, 0.17, 0.28],
			waterMid: [0.04, 0.42, 0.48],
			waterfallGlow: 0.88
		}
	},
	{
		at: 260,
		palette: {
			aoStrength: 0.7,
			bounce: [0.2, 0.24, 0.14],
			dark: [0.3, 0.28, 0.45],
			foam: [0.94, 0.98, 0.96],
			foamReach: 0.74,
			foliage: [0.78, 0.92, 0.26],
			foliageGlow: 0.78,
			ink: [0.075, 0.072, 0.11],
			inkCrisp: 0.84,
			lit: [1.08, 1.02, 0.87],
			mid: [0.62, 0.75, 0.87],
			midBias: 0.14,
			mist: [0.78, 0.86, 0.84],
			mistBase: 2,
			mistDensity: 0.58,
			reflectWeight: 0.46,
			sunWarmth: 0.34,
			waterClarity: 1.9,
			waterHigh: [0.28, 0.8, 0.74],
			waterLow: [0.02, 0.2, 0.3],
			waterMid: [0.05, 0.5, 0.54],
			waterfallGlow: 0.95
		}
	},
	{
		at: 470,
		palette: {
			aoStrength: 0.78,
			bounce: [0.26, 0.16, 0.14],
			dark: [0.26, 0.21, 0.42],
			foam: [0.87, 0.89, 0.96],
			foamReach: 0.58,
			foliage: [0.98, 0.48, 0.2],
			foliageGlow: 0.72,
			ink: [0.068, 0.052, 0.112],
			inkCrisp: 0.92,
			lit: [1.08, 0.94, 0.82],
			mid: [0.58, 0.59, 0.85],
			midBias: 0.1,
			mist: [0.58, 0.56, 0.78],
			mistBase: 14,
			mistDensity: 0.7,
			reflectWeight: 0.52,
			sunWarmth: 0.32,
			waterClarity: 1.35,
			waterHigh: [0.3, 0.48, 0.64],
			waterLow: [0.04, 0.1, 0.24],
			waterMid: [0.09, 0.24, 0.42],
			waterfallGlow: 0.85
		}
	},
	{
		at: 680,
		palette: {
			aoStrength: 0.76,
			bounce: [0.31, 0.18, 0.13],
			dark: [0.31, 0.23, 0.4],
			foam: [0.94, 0.95, 0.93],
			foamReach: 0.72,
			foliage: [0.86, 0.72, 0.34],
			foliageGlow: 0.58,
			ink: [0.084, 0.06, 0.11],
			inkCrisp: 0.9,
			lit: [1.1, 0.96, 0.82],
			mid: [0.64, 0.59, 0.8],
			midBias: 0.11,
			mist: [0.85, 0.78, 0.75],
			mistBase: 0,
			mistDensity: 0.74,
			reflectWeight: 0.44,
			sunWarmth: 0.36,
			waterClarity: 1.5,
			waterHigh: [0.34, 0.62, 0.68],
			waterLow: [0.03, 0.15, 0.26],
			waterMid: [0.08, 0.34, 0.46],
			waterfallGlow: 0.92
		}
	}
]

// Sixteen vec4f slots in Palette uniform (6 sky/cloud/ink + 10 biome material slots).
export const PALETTE = 64

type BiomePalette = {
	readonly aoStrength: number
	readonly bounce: Vec3
	readonly dark: Vec3
	readonly foam: Vec3
	readonly foamReach: number
	readonly foliage: Vec3
	readonly foliageGlow: number
	readonly ink: Vec3
	readonly inkCrisp: number
	readonly lit: Vec3
	readonly mid: Vec3
	readonly midBias: number
	readonly mist: Vec3
	readonly mistBase: number
	readonly mistDensity: number
	readonly reflectWeight: number
	readonly sunWarmth: number
	readonly waterClarity: number
	readonly waterHigh: Vec3
	readonly waterLow: Vec3
	readonly waterMid: Vec3
	readonly waterfallGlow: number
}

type BiomeStop = {readonly at: number; readonly palette: BiomePalette}

function lerpVec3(a: Vec3, b: Vec3, t: number) {
	return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)] as const satisfies Vec3
}

// Smoothly samples the biome palette along road metres (zero discontinuities).
export function biomeAt(metres: number) {
	if (metres <= BIOME_STOPS[0].at) return BIOME_STOPS[0].palette
	if (metres >= BIOME_STOPS[3].at) return BIOME_STOPS[3].palette
	const nextIndex = pipe(
		BIOME_STOPS,
		Array.findFirstIndex(stop => metres <= stop.at),
		Option.getOrElse(Function.constant(3))
	)
	const a = BIOME_STOPS[Number.max(0, Number.decrement(nextIndex))] ?? BIOME_STOPS[0]
	const b = BIOME_STOPS[nextIndex] ?? BIOME_STOPS[3]
	const t = smooth(clamp((metres - a.at) / Number.max(1, b.at - a.at)), 0, 1)
	return {
		aoStrength: lerp(a.palette.aoStrength, b.palette.aoStrength, t),
		bounce: lerpVec3(a.palette.bounce, b.palette.bounce, t),
		dark: lerpVec3(a.palette.dark, b.palette.dark, t),
		foam: lerpVec3(a.palette.foam, b.palette.foam, t),
		foamReach: lerp(a.palette.foamReach, b.palette.foamReach, t),
		foliage: lerpVec3(a.palette.foliage, b.palette.foliage, t),
		foliageGlow: lerp(a.palette.foliageGlow, b.palette.foliageGlow, t),
		ink: lerpVec3(a.palette.ink, b.palette.ink, t),
		inkCrisp: lerp(a.palette.inkCrisp, b.palette.inkCrisp, t),
		lit: lerpVec3(a.palette.lit, b.palette.lit, t),
		mid: lerpVec3(a.palette.mid, b.palette.mid, t),
		midBias: lerp(a.palette.midBias, b.palette.midBias, t),
		mist: lerpVec3(a.palette.mist, b.palette.mist, t),
		mistBase: lerp(a.palette.mistBase, b.palette.mistBase, t),
		mistDensity: lerp(a.palette.mistDensity, b.palette.mistDensity, t),
		reflectWeight: lerp(a.palette.reflectWeight, b.palette.reflectWeight, t),
		sunWarmth: lerp(a.palette.sunWarmth, b.palette.sunWarmth, t),
		waterClarity: lerp(a.palette.waterClarity, b.palette.waterClarity, t),
		waterHigh: lerpVec3(a.palette.waterHigh, b.palette.waterHigh, t),
		waterLow: lerpVec3(a.palette.waterLow, b.palette.waterLow, t),
		waterMid: lerpVec3(a.palette.waterMid, b.palette.waterMid, t),
		waterfallGlow: lerp(a.palette.waterfallGlow, b.palette.waterfallGlow, t)
	} satisfies BiomePalette
}

// Writes the hour- and rain-adapted biome palette into slots 5..15 of the Palette uniform buffer.
export function fillBiome(options: {
	readonly metres: number
	readonly night: number
	readonly palette: Float32Array
	readonly rain: number
}) {
	const b = biomeAt(options.metres)
	const night = clamp(options.night)
	const rain = clamp(options.rain)
	const dusk = Math.sin(Math.PI * night) ** 2
	const coolMoon = smooth(night, 0.55, 0.98)

	// Adapt biome lit/mid/dark/mist/water smoothly for dusk, night and rain.
	const lit = lerpVec3(
		lerpVec3(b.lit, [b.lit[0] * 1.08, b.lit[1] * 0.84, b.lit[2] * 0.7], dusk * (1 - rain * 0.35)),
		[0.64, 0.72, 0.96],
		coolMoon
	)
	const mid = lerpVec3(
		lerpVec3(b.mid, [b.mid[0] * 0.96, b.mid[1] * 0.82, b.mid[2] * 1.04], dusk),
		[0.34, 0.4, 0.68],
		coolMoon
	)
	const dark = lerpVec3(
		lerpVec3(b.dark, [b.dark[0] * 0.9, b.dark[1] * 0.78, b.dark[2] * 1.08], dusk),
		[0.18, 0.19, 0.38],
		coolMoon
	)
	const mist = lerpVec3(
		lerpVec3(lerpVec3(b.mist, [0.84, 0.52, 0.44], dusk * 0.72), [0.18, 0.2, 0.38], coolMoon),
		[0.58, 0.61, 0.69],
		rain * (1 - coolMoon * 0.6)
	)
	const waterLow = lerpVec3(lerpVec3(b.waterLow, [0.09, 0.08, 0.19], dusk * 0.75), [0.03, 0.06, 0.14], coolMoon)
	const waterMid = lerpVec3(lerpVec3(b.waterMid, [0.24, 0.19, 0.32], dusk * 0.75), [0.06, 0.14, 0.25], coolMoon)
	const waterHigh = lerpVec3(lerpVec3(b.waterHigh, [0.48, 0.35, 0.42], dusk * 0.7), [0.14, 0.24, 0.38], coolMoon)
	const foam = lerpVec3(lerpVec3(b.foam, [0.96, 0.7, 0.48], dusk * 0.7), [0.46, 0.54, 0.7], coolMoon)
	const foliage = lerpVec3(lerpVec3(b.foliage, [1, 0.58, 0.26], dusk * 0.65), [0.24, 0.46, 0.62], coolMoon)

	// Blend biome ink hue subtly into slot 5 (line).
	forRange(0, 3, ch => {
		const baseInk = options.palette[20 + ch] ?? 0.08
		options.palette.set([lerp(baseInk, b.ink[ch] ?? baseInk, 0.65)], 20 + ch)
	})
	options.palette.set([b.inkCrisp], 23)

	options.palette.set([...lit, b.sunWarmth * (1 - rain * 0.5)], 24)
	options.palette.set([...mid, b.midBias], 28)
	options.palette.set([...dark, b.aoStrength * (1 - rain * 0.15)], 32)
	options.palette.set([...b.bounce, b.mistBase], 36)
	options.palette.set([...mist, b.mistDensity + rain * 0.22], 40)
	options.palette.set([...waterLow, b.waterClarity], 44)
	options.palette.set([...waterMid, b.foamReach], 48)
	options.palette.set([...waterHigh, clamp(b.reflectWeight + rain * 0.16)], 52)
	options.palette.set([...foam, b.waterfallGlow], 56)
	options.palette.set([...foliage, b.foliageGlow * (1 - rain * 0.45)], 60)
}
