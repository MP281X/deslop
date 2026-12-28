// The iron rings of Lisbon, each set by hand: where it hangs on its wall, and where whoever throws at it lands.
import {ironRing} from './land.ts'
import type {IronRing} from './land.ts'
import type {Vec3} from './math.ts'

export const RINGS: readonly IronRing[] = [
	// Up to the low terraces, over their walls.
	ironRing([51, 7.18, 55.17], [51, 7.89, 52.55]),
	ironRing([63.48, 8.66, 40], [62.15, 9.2, 40]),
	// Out of the lower street, over the wall and the rail of the square.
	ironRing([79.66, 10.3, 57.5], [83.6, 10.1, 57.5]),
	ironRing([79.8, 10.3, 66], [83.4, 10.1, 66]),
	// Up to the roofs on the north side.
	ironRing([67, 10.27, 31.78], [67, 10.97, 29.85]),
	ironRing([73.8, 12.27, 31.83], [73.8, 12.97, 29.9]),
	ironRing([82, 14.17, 31.63], [82, 14.87, 29.7]),
	// From one roof to the next.
	ironRing([85.15, 14.8, 30], [86.45, 15.16, 30]),
	// Up to the long roof on the south side.
	ironRing([75, 8.86, 75.2], [75, 9.5, 77.2])
]

// What there is to find at the end of the roofs: a great sword somebody left standing there.
export const SWORD: Vec3 = [91.2, 15.15, 29.2]
