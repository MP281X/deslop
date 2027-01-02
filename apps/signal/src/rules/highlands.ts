// Folded ridges over river valleys: meadows and groves below, bare rock and snow above.
import type {Biome, Look} from './biome.ts'

export const PAINT: Look = {
	colours: {
		algae: [[0.156, 0.29, 0.278]],
		grass: [
			[0.245, 0.353, 0.234],
			[0.739, 0.601, 0.309]
		],
		leaf: [
			[0.103, 0.273, 0.225],
			[0.354, 0.502, 0.284],
			[0.732, 0.677, 0.291]
		],
		moss: [[0.414, 0.475, 0.264]],
		needle: [[0.66, 0.83, 0.94]],
		pool: [
			[0.267, 0.511, 0.467],
			[0.103, 0.269, 0.347]
		],
		sand: [
			[0.456, 0.325, 0.215],
			[0.866, 0.735, 0.477]
		],
		slate: [
			[0.295, 0.356, 0.41],
			[0.65, 0.687, 0.666]
		],
		tip: [[0.107, 0.079, 0.023]]
	},
	growth: {bush: 0.74, crown: 0.052, fern: 1, flower: 0.61, meadow: 1, reed: 0.49, spire: 0.009},
	rock: {from: 43, level: 0.77, white: 62}
}

export const HIGHLANDS: Biome = {
	folk: ['first', 'caged', 'half', 'torn'],
	map: {grove: [143, 163, 112], high: [212, 200, 191], meadow: [234, 208, 150], rise: [24, 59]},
	places: {
		road: ['watch', 'load', 'course', 'streamers', 'roof', 'stump', 'wall', 'statues', 'streamers'],
		small: ['pillar', 'image', 'vault', 'sign'],
		wide: ['camp', 'course', 'lookout', 'cloister', 'market', 'inn']
	},
	settlements: [
		{above: -Infinity, name: 'tower', upTo: 0.14},
		{above: -Infinity, name: 'aqueduct', upTo: 0.28},
		{above: -Infinity, name: 'market', upTo: 0.46},
		{above: -Infinity, name: 'cloister', upTo: 0.62},
		{above: -Infinity, name: 'weir', upTo: 0.8},
		{above: -Infinity, name: 'village', upTo: 1}
	],
	snow: [53, 67],
	sounds: {birds: {below: 36, grove: 0.08}, crest: 28, wind: 47},
	// Broad grounded boulders, never upright pointed ones.
	stones: {
		dry: {
			chance: [0.072, 0.077],
			half: {x: [0.72, 0.96], z: [0.64, 0.74]},
			matched: true,
			name: 'outcrop',
			rise: [0.42, 0.76],
			slope: 0.48,
			snowRise: 0.48
		},
		shore: {
			chance: [0.24, 0],
			half: {x: [0.62, 0.76], z: [0.54, 0.58]},
			matched: false,
			name: 'outcrop',
			rise: [0.3, 0.46],
			slope: 0.4,
			snowRise: 0
		}
	},
	style: 'split',
	trees: {
		chance: {anywhere: 0.21, grove: 0.78, snow: 0.48},
		high: {height: [6, 7], trees: [{name: 'pine', upTo: 1}]},
		line: [30, 14],
		low: {
			height: [3.3, 4],
			trees: [
				{name: 'oak', upTo: 0.36},
				{name: 'orchard', upTo: 0.68},
				{name: 'birch', upTo: 1}
			]
		}
	},
	wind: [2, 58]
}
