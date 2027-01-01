// Everything the fight draws, in the order it is drawn. One more is a file and a line in this list.
import {Array, Effect, Predicate} from 'effect'

import {Blades} from './blades.ts'
import {Brush} from './brush.ts'
import {Cracks} from './cracks.ts'
import {Drips} from './drips.ts'
import {Edges} from './edges.ts'
import type {FightEffect, Kit, Landscape, Picture} from './effect.ts'
import {Embers} from './embers.ts'
import {Fire} from './fire.ts'
import {Floor} from './floor.ts'
import {Footmarks} from './footmarks.ts'
import {Fronts} from './fronts.ts'
import {Ground} from './ground.ts'
import {Impacts} from './impacts.ts'
import {Keyhole} from './keyhole.ts'
import {Lanes} from './lanes.ts'
import {Pen} from './pen.ts'
import {Pools} from './pools.ts'
import {Prints} from './prints.ts'
import {Health} from './ring.ts'
import {Sheet} from './sheet.ts'
import {Spray} from './spray.ts'
import {Stains} from './stains.ts'
import {makeStrokes} from './strokes.ts'
import {Tracks} from './tracks.ts'
import {Trails} from './trails.ts'
import {Warnings} from './warnings.ts'
import {World} from './world.ts'

import type {Engine, RenderStateOptions} from '#render/engine.ts'

export type Effects = {
	readonly draw: (pass: GPURenderPassEncoder) => void
	readonly update: (frame: Picture) => RenderStateOptions
}

export const makeEffects = Effect.fnUntraced(function* (engine: Engine, bank: Landscape) {
	const pen = new Pen()
	const edges = new Edges()
	const floor = new Floor(pen, bank)
	const kit: Kit = {
		bank,
		edges,
		embers: new Embers(pen),
		floor,
		ground: new Ground(bank.terrain),
		pen,
		warnings: new Warnings(pen, edges, floor),
		world: new World(pen)
	}
	const prints = new Prints(kit)
	const effects: readonly FightEffect[] = [
		kit.edges,
		new Brush(kit),
		// On the ground, which ages its marks once all of them are laid.
		new Stains(kit),
		new Footmarks(kit),
		new Pools(kit),
		new Lanes(kit),
		new Fire(kit),
		// With the pen. What comes later lies over what came before.
		new Trails(kit),
		new Blades(kit),
		new Cracks(kit),
		new Sheet(kit),
		new Tracks(kit),
		new Drips(kit),
		new Fronts(kit),
		new Keyhole(kit),
		kit.embers,
		new Spray(kit),
		new Impacts(kit),
		kit.ground,
		kit.warnings,
		// Of the figures, and of the whole picture.
		prints,
		new Health(kit),
		kit.world
	]
	const whole = Array.filter(effects, one => Predicate.isNotUndefined(one.state))
	const draw = yield* makeStrokes(engine, pen, prints, kit.ground)
	return {
		draw,
		update: frame => {
			pen.look(frame.cam)
			for (const one of effects) one.step?.(frame)
			for (const event of frame.events) for (const one of effects) one.hear?.(event, frame)
			for (const one of effects) one.draw?.(frame)
			return Array.reduce(whole, {}, (all: RenderStateOptions, one) => ({...all, ...one.state?.(frame)}))
		}
	} satisfies Effects
})
