// What a stretch of country is made of. One record is one biome.
import type {Option} from 'effect'

import type {EnemyName} from './kinds.ts'
import type {SettlementName} from './settlements.ts'
import type {StructureName} from './structures.ts'

export type Shore = (x: number, z: number) => number
// Where a river drops: the lip, which way is upstream, how far it falls and the mean height of its water there.
export type Falls = {
	readonly drop: number
	readonly dx: number
	readonly dz: number
	readonly level: number
	readonly x: number
	readonly z: number
}
// What a knot is drawn round: the shore made by hand, and falls nearby.
export type Round = {readonly falls: Option.Option<Falls>; readonly shore: Shore}
// One knot of the lattice.
export type Knot = {
	bed: number
	readonly fall: number
	readonly grove: number
	readonly i: number
	readonly j: number
	readonly snow: number
	readonly water: number
}

// A size and what a throw of the dice adds to it.
export type Spread = readonly [number, number]
export type Stone = {
	// How often one lies there, and how much more often in the snow.
	readonly chance: Spread
	readonly half: {readonly x: Spread; readonly z: Spread}
	// Whether all those of one field are equally deep.
	readonly matched: boolean
	readonly name: typeof StructureName.Type
	readonly rise: Spread
	// The steepest ground it rests on.
	readonly slope: number
	readonly snowRise: number
}
export type Wood = {
	readonly height: Spread
	// Each kind up to its share of the dice.
	readonly trees: readonly {readonly name: typeof StructureName.Type; readonly upTo: number}[]
}
export type Colour = readonly [number, number, number]

export type Biome = {
	// The common enemies who live there.
	readonly folk: readonly [typeof EnemyName.Type, ...(typeof EnemyName.Type)[]]
	readonly land: {
		readonly falls: (i: number, j: number, seed: number) => Option.Option<Falls>
		readonly sample: (i: number, j: number, seed: number, round: Round) => Knot
	}
	// How it is painted.
	readonly look: {
		// From the hollows to the ridges, 0 to 1.
		readonly colours: {
			// On rock the water reaches.
			readonly algae: readonly [Colour]
			readonly grass: readonly [Colour, Colour]
			readonly leaf: readonly [Colour, Colour, Colour]
			readonly moss: readonly [Colour]
			// What needles take away from the leaves.
			readonly needle: readonly [Colour]
			// Shallow and deep water.
			readonly pool: readonly [Colour, Colour]
			readonly sand: readonly [Colour, Colour]
			readonly slate: readonly [Colour, Colour]
			readonly snow: readonly [Colour]
			// What the tips of the grass and the seams of the rock add.
			readonly tip: readonly [Colour]
			readonly vein: readonly [Colour]
		}
		// How dense meadow and ferns stand, and how high the dice must fall for bushes, flowers and reeds.
		readonly growth: {
			readonly bush: number
			// The share of the ground's dice under which a crown stands far away, and under which it is a spire.
			readonly crown: number
			readonly fern: number
			readonly flower: number
			readonly meadow: number
			readonly reed: number
			readonly spire: number
		}
		readonly rock: {
			// How many beds of rock lie in a metre, and how they lean to the east and the south.
			readonly beds: number
			readonly east: number
			// The height from which it shows bare, and the one where snow is whole.
			readonly from: number
			// How level ground must be to hold soil.
			readonly level: number
			readonly south: number
			readonly white: number
		}
	}
	// The colours of its meadows, groves and heights on the map, and between which heights the last take over.
	readonly map: {readonly grove: Colour; readonly high: Colour; readonly meadow: Colour; readonly rise: Spread}
	// The first whose share of the dice is not used up, on ground above its height.
	readonly settlements: readonly {
		readonly above: number
		readonly name: typeof SettlementName.Type
		readonly upTo: number
	}[]
	// Between these heights the ground turns white.
	readonly snow: Spread
	// Birds sing up to a height and in groves, the wind howls above one, and a cliff's edge is heard from another on.
	readonly sounds: {
		readonly birds: {readonly below: number; readonly grove: number}
		readonly crest: number
		readonly wind: number
	}
	readonly stones: {readonly dry: Stone; readonly shore: Stone}
	// How often a tree stands on dry ground: anywhere, in a grove, and less in the snow.
	readonly trees: {
		readonly chance: {readonly anywhere: number; readonly grove: number; readonly snow: number}
		readonly high: Wood
		// The height above which the high wood stands, and how much a thick grove lifts it.
		readonly line: Spread
		readonly low: Wood
	}
	// Between these heights the wind gets a hold of whoever stands there.
	readonly wind: Spread
}
