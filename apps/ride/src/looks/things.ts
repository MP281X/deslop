import {Air} from './air.ts'
import {BowPicture} from './bow.ts'
import {CrownPicture} from './crown.ts'
import {Giants} from './giants.ts'
import {Grass} from './grass.ts'
import {GroundPicture} from './ground.ts'
import type {Thing} from './look.ts'
import {Riders} from './riders.ts'
import {Scarves} from './scarves.ts'
import {Scenery} from './scenery.ts'
import {Shade} from './shade.ts'
import type {Stage} from './stage.ts'
import {Water} from './water.ts'

// Everything there is in the world, in every look: what is near and hides the most comes first, and of what is clear the lowest. A new thing is one file and its line here.
export function makeThings(stage: Stage): readonly Thing[] {
	return [
		new Riders(stage),
		new Scarves(stage),
		new CrownPicture(stage),
		new Giants(stage),
		new Water(stage),
		new Shade(stage),
		new Air(stage),
		new Grass(stage),
		new Scenery(stage),
		new GroundPicture(stage),
		new BowPicture(stage)
	]
}
