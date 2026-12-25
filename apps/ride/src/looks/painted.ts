// Today's look: everything is brush strokes that lie on the things themselves.
import {Air} from './air.ts'
import {Giants} from './giants.ts'
import {Grass} from './grass.ts'
import {GroundPicture} from './ground.ts'
import type {Look, Picture} from './look.ts'
import {Riders} from './riders.ts'
import {Scarves} from './scarves.ts'
import {Scenery} from './scenery.ts'
import {Shade} from './shade.ts'
import {makeSky} from './sky.ts'
import type {Sky} from './sky.ts'
import type {Stage} from './stage.ts'
import {Tile} from './tile.ts'

import type {Camera} from '#game/camera.ts'
import {TICKS} from '#game/world.ts'
import type {World} from '#game/world.ts'
import {VariantId} from '#room/contract.ts'

class Painted implements Picture {
	private readonly gl: WebGL2RenderingContext
	private readonly stage: Stage
	private readonly tile: Tile
	private readonly air: Air
	private readonly giants: Giants
	private readonly grass: Grass
	private readonly ground: GroundPicture
	private readonly riders: Riders
	private readonly scarves: Scarves
	private readonly scenery: Scenery
	private readonly shade: Shade
	private readonly sky: Sky

	public constructor(stage: Stage, sky: Sky) {
		this.gl = stage.gl
		this.stage = stage
		this.sky = sky
		this.tile = new Tile(stage)
		this.air = new Air(stage)
		this.giants = new Giants(stage)
		this.grass = new Grass(stage)
		this.ground = new GroundPicture(stage)
		this.riders = new Riders(stage)
		this.scarves = new Scarves(stage)
		this.scenery = new Scenery(stage)
		this.shade = new Shade(stage)
	}

	public finish() {
		this.stage.link()
		this.tile.paint()
	}

	public draw(world: World, camera: Camera) {
		this.tile.use()
		this.scenery.place(world.mine.rider.s, world.land, camera.origin)
		this.stage.share(world, camera)
		this.gl.clearColor(0.25, 0.45, 0.85, 1)
		// oxlint-disable-next-line no-bitwise -- WebGL takes what to clear as bits
		this.gl.clear(this.gl.COLOR_BUFFER_BIT | this.gl.DEPTH_BUFFER_BIT)
		this.riders.draw(world.figures, camera.origin)
		this.scarves.draw(world.figures, Math.floor(world.time * TICKS), camera.origin)
		this.giants.draw(world.sight, camera.origin, world.mine.rider.heat)
		for (const pieces of world.pieces) {
			this.giants.drawPieces(pieces, camera.origin, camera.eye, [
				world.mine.rider.x,
				world.mine.rider.y + 1.5,
				camera.origin - world.mine.rider.s
			])
		}
		this.air.draw(world.strokes.all, camera.origin)
		this.grass.draw()
		this.shade.draw(world.figures.length)
		this.scenery.draw()
		this.ground.draw()
		this.sky.draw(camera.yaw, camera.half)
	}
}

export const painted: Look = {
	id: VariantId.make('painted'),
	*make(stage) {
		const sky = yield* makeSky(stage)
		const picture = new Painted(stage, sky)
		while (!stage.isReady()) yield
		picture.finish()
		return picture
	},
	name: 'Painted'
}
