// Every kind of country, by its share in the climate.
import {Array, Number, Schema, Struct} from 'effect'

import type {Biome} from './biome.ts'
import {climateAt} from './climate.ts'
import {HIGHLANDS} from './highlands.ts'
import {lerp, smooth} from './math.ts'

// Limestone shelves with a fall at every step. Light woods, and people wherever the water comes down.
const SPLITWATER: Biome = {
	...HIGHLANDS,
	folk: ['first', 'half', 'first', 'caged'],
	map: {grove: [141, 172, 134], high: [233, 226, 203], meadow: [238, 219, 166], rise: [30, 72]},
	places: {
		road: ['course', 'arcade', 'wall', 'watch', 'streamers', 'load', 'ribs', 'statues', 'stump'],
		small: ['pillar', 'sign', 'vault', 'image'],
		wide: ['course', 'market', 'cloister', 'lookout', 'camp', 'inn']
	},
	style: 'split',
	trees: {
		...HIGHLANDS.trees,
		chance: {anywhere: 0.18, grove: 0.74, snow: 0.48},
		low: {
			height: [3.6, 4.4],
			trees: [
				{name: 'orchard', upTo: 0.42},
				{name: 'birch', upTo: 1}
			]
		}
	}
}

// Slate ridges under one wind. A few bent pines hold on; whoever lives here built low and heavy.
const BLACK_COMB: Biome = {
	...HIGHLANDS,
	folk: ['half', 'torn', 'half', 'first'],
	map: {grove: [150, 160, 166], high: [240, 243, 246], meadow: [186, 188, 191], rise: [14, 42]},
	places: {
		road: ['roof', 'watch', 'poles', 'wall', 'course', 'load', 'statues', 'streamers', 'watch'],
		small: ['banner', 'sign', 'image', 'pillar'],
		wide: ['refuge', 'lookout', 'tank', 'camp', 'course', 'inn']
	},
	settlements: [
		{above: -Infinity, name: 'tower', upTo: 0.2},
		{above: -Infinity, name: 'market', upTo: 0.42},
		{above: -Infinity, name: 'weir', upTo: 0.66},
		{above: -Infinity, name: 'village', upTo: 1}
	],
	sounds: {birds: {below: 0, grove: 0}, crest: 18, wind: 24},
	stones: {...HIGHLANDS.stones, dry: {...HIGHLANDS.stones.dry, chance: [0.03, 0]}},
	style: 'comb',
	trees: {
		chance: {anywhere: 0.1, grove: 0, snow: 0.05},
		high: {height: [5, 4.5], trees: [{name: 'bent_pine', upTo: 1}]},
		line: [0, 0],
		low: {height: [5, 4.5], trees: [{name: 'bent_pine', upTo: 1}]}
	},
	wind: [-14, 30]
}

// Sunken lanes between the roots of giants. Oaks fill the gaps, and what was built is being taken back.
const ROOTVAULT: Biome = {
	...HIGHLANDS,
	folk: ['torn', 'caged', 'first', 'caged'],
	map: {grove: [96, 128, 92], high: [170, 178, 138], meadow: [190, 184, 116], rise: [26, 62]},
	places: {
		road: ['arch', 'wall', 'arcade', 'ribs', 'watch', 'statues', 'streamers', 'load'],
		small: ['arch', 'vault', 'image', 'sign'],
		wide: ['cloister', 'gateway', 'hall', 'camp', 'lookout', 'inn']
	},
	settlements: [
		{above: -Infinity, name: 'aqueduct', upTo: 0.18},
		{above: -Infinity, name: 'cloister', upTo: 0.44},
		{above: -Infinity, name: 'market', upTo: 0.64},
		{above: -Infinity, name: 'village', upTo: 1}
	],
	sounds: {birds: {below: 44, grove: -0.3}, crest: 34, wind: 58},
	style: 'root',
	trees: {
		...HIGHLANDS.trees,
		chance: {anywhere: 0.26, grove: 0.6, snow: 0.48},
		line: [44, 14],
		low: {
			height: [4.2, 4.6],
			trees: [
				{name: 'oak', upTo: 0.76},
				{name: 'birch', upTo: 1}
			]
		}
	},
	wind: [18, 74]
}

export const BIOMES = {comb: BLACK_COMB, open: HIGHLANDS, root: ROOTVAULT, split: SPLITWATER} as const

export const Channel = Schema.Literals([0, 1, 2])
// Where two kinds of country meet, their colours run into one another.
export function tint(
	climate: ReturnType<typeof climateAt>,
	channel: typeof Channel.Type,
	grove: number,
	height: number
) {
	return Number.sumAll(
		Array.map(Struct.keys(BIOMES), kind => {
			const colours = BIOMES[kind].map
			const low = lerp(colours.meadow[channel], colours.grove[channel], grove)
			return climate[kind] * lerp(low, colours.high[channel], smooth(height, ...colours.rise))
		})
	)
}

export function biomeAt(x: number, z: number, seed: number): Biome {
	const climate = climateAt(x, z, seed)
	if (climate.comb > 0.5) return BIOMES.comb
	if (climate.root > 0.5) return BIOMES.root
	return climate.split > 0.5 ? BIOMES.split : BIOMES.open
}
