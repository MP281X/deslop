// What lives on a stretch of country and what is built there. One record is one biome; the land itself is in `relief.ts`.
import type {Option} from 'effect'

import type {EnemyName} from './kinds.ts'
import type {Style} from './mason.ts'
import type {Flat, Two, Vec3} from './math.ts'
import type {PlaceName} from './places.ts'
import type {SettlementName} from './settlements.ts'
import type {StructureName} from './structures.ts'
import type {WaysideName} from './waysides.ts'

export type Shore = (x: number, z: number) => number
// Where a river drops: the lip, which way is upstream, how far it falls and the mean height of its water there.
export type Falls = Flat & {readonly drop: number; readonly dx: number; readonly dz: number; readonly level: number}
// What a knot is drawn round: the shore made by hand, and falls nearby.
export type Round = {readonly falls: Option.Option<Falls>; readonly shore: Shore}
// One knot of the lattice.
export type Knot = {
	bed: number
	readonly fall: number
	readonly grove: number
	readonly i: number
	readonly j: number
	snow: number
	water: number
}

// Of a pair the second is what a throw of the dice adds to the first.
export type Stone = {
	// How often one lies there, and how much more often in the snow.
	readonly chance: Two
	readonly half: {readonly x: Two; readonly z: Two}
	// Whether all those of one field are equally deep.
	readonly matched: boolean
	readonly name: typeof StructureName.Type
	readonly rise: Two
	// The steepest ground it rests on.
	readonly slope: number
	readonly snowRise: number
}
export type Wood = {
	readonly height: Two
	// Each kind up to its share of the dice.
	readonly trees: readonly {readonly name: typeof StructureName.Type; readonly upTo: number}[]
}

// How the land is painted.
export type Look = {
	// From the hollows to the ridges, 0 to 1.
	readonly colours: {
		// On rock the water reaches.
		readonly algae: readonly [Vec3]
		readonly grass: readonly [Vec3, Vec3]
		readonly leaf: readonly [Vec3, Vec3, Vec3]
		readonly moss: readonly [Vec3]
		// What needles take away from the leaves.
		readonly needle: readonly [Vec3]
		// Shallow and deep water.
		readonly pool: readonly [Vec3, Vec3]
		readonly sand: readonly [Vec3, Vec3]
		readonly slate: readonly [Vec3, Vec3]
		// What the tips of the grass add.
		readonly tip: readonly [Vec3]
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
		// The height from which it shows bare, and the one where snow is whole.
		readonly from: number
		// How level ground must be to hold soil.
		readonly level: number
		readonly white: number
	}
}

export type Biome = {
	// The common enemies who live there.
	readonly folk: readonly [typeof EnemyName.Type, ...(typeof EnemyName.Type)[]]
	// The colours of its meadows, groves and heights on the map, and between which heights the last take over.
	readonly map: {readonly grove: Vec3; readonly high: Vec3; readonly meadow: Vec3; readonly rise: Two}
	// What stands on a shelf between two settlements: where there is room for one thing, and where for several. And what
	// stands beside a road or over it.
	readonly places: {
		readonly road: readonly [typeof WaysideName.Type, ...(typeof WaysideName.Type)[]]
		readonly small: readonly [typeof PlaceName.Type, ...(typeof PlaceName.Type)[]]
		readonly wide: readonly [typeof PlaceName.Type, ...(typeof PlaceName.Type)[]]
	}
	// The first whose share of the dice is not used up, on ground above its height.
	readonly settlements: readonly {
		readonly above: number
		readonly name: typeof SettlementName.Type
		readonly upTo: number
	}[]
	// Between these heights the ground turns white.
	readonly snow: Two
	// Birds sing up to a height and in groves, the wind howls above one, and a cliff's edge is heard from another on.
	readonly sounds: {
		readonly birds: {readonly below: number; readonly grove: number}
		readonly crest: number
		readonly wind: number
	}
	readonly stones: {readonly dry: Stone; readonly shore: Stone}
	// How its towns are built.
	readonly style: Style
	// How often a tree stands on dry ground: anywhere, in a grove, and less in the snow.
	readonly trees: {
		readonly chance: {readonly anywhere: number; readonly grove: number; readonly snow: number}
		readonly high: Wood
		// The height above which the high wood stands, and how much a thick grove lifts it.
		readonly line: Two
		readonly low: Wood
	}
	// Between these heights the wind gets a hold of whoever stands there.
	readonly wind: Two
}
