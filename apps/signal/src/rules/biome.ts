// What lives on a stretch of country and what is built there. One record is one biome; the land itself is in `relief.ts`.
import type {EnemyName} from './kinds.ts'
import type {Style} from './mason.ts'
import type {PlaceName} from './places.ts'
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
	// The colours of its meadows, groves and heights on the map, and between which heights the last take over.
	readonly map: {readonly grove: Colour; readonly high: Colour; readonly meadow: Colour; readonly rise: Spread}
	// What stands on a shelf between two settlements: where there is room for one thing, and where for several.
	readonly places: {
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
	readonly snow: Spread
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
		readonly line: Spread
		readonly low: Wood
	}
	// Between these heights the wind gets a hold of whoever stands there.
	readonly wind: Spread
}
