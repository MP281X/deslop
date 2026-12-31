// Folded ridges over river valleys: meadows and groves below, bare rock and snow above.
import type {Biome} from './biome.ts'

export const HIGHLANDS: Biome = {
	folk: ['first', 'caged', 'half', 'torn'],
	map: {grove: [143, 163, 112], high: [212, 200, 191], meadow: [234, 208, 150], rise: [24, 59]},
	places: {small: ['pillar', 'image', 'vault', 'sign'], wide: ['camp', 'course', 'lookout', 'cloister', 'market']},
	settlements: [
		{above: -Infinity, name: 'tower', upTo: 0.28},
		{above: -Infinity, name: 'aqueduct', upTo: 0.54},
		{above: 29, name: 'hamlet', upTo: 1},
		{above: -Infinity, name: 'town', upTo: 1}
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
