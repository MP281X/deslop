// The painted sheets on the graphics card, one pair for each stuff a town is made of.
import {Predicate, Record, Schema, Tuple} from 'effect'

import {gear} from './gear.ts'
import {clouds, cloth, metal, mural, paving, posters, tiles, wall} from './paint.ts'
import type {Sheet} from './sheet.ts'
import type {Program, Stage} from './stage.ts'
import type {World} from './world.ts'

import type {Stuff} from '#places/town.ts'

const Fit = Schema.Literals(['fitted', 'tiled'])

// Every stuff a town is made of, and what the hero wears.
export type Skins = Readonly<Record<Stuff, Skin> & {readonly gear: Skin}>

export type Skin = {
	readonly height: WebGLTexture
	readonly paint: WebGLTexture
	readonly scale: readonly [number, number]
}

function skinOf(stage: Stage, sheet: Sheet, use: typeof Fit.Type) {
	return {
		height: stage.createCanvasTexture(sheet.relief.canvas, 'relief'),
		paint: stage.createCanvasTexture(sheet.colour.canvas, 'colour'),
		scale: use === 'fitted' ? Tuple.make(1, 1) : Tuple.make(1 / sheet.wide, 1 / sheet.tall)
	} satisfies Skin
}

function dye(stage: Stage, colour: readonly [number, number, number]) {
	return stage.createDataTexture(1, 1, new Uint8Array([...colour, 255]), {
		format: stage.gl.RGBA,
		internalFormat: stage.gl.RGBA8,
		type: stage.gl.UNSIGNED_BYTE
	})
}

export class Sheets {
	readonly clouds: WebGLTexture
	private readonly stage: Stage
	private readonly skins: Skins

	constructor(stage: Stage) {
		const plain: Skin = {height: dye(stage, [128, 30, 0]), paint: dye(stage, [255, 255, 255]), scale: [1, 1]}
		this.stage = stage
		this.skins = {
			cloth: skinOf(stage, cloth(), 'tiled'),
			gear: skinOf(stage, gear(), 'tiled'),
			glow: plain,
			metal: skinOf(stage, metal(), 'tiled'),
			mural: skinOf(stage, mural(), 'fitted'),
			pave: skinOf(stage, paving(), 'tiled'),
			plain,
			post: skinOf(stage, posters(), 'fitted'),
			tile: skinOf(stage, tiles(), 'tiled'),
			wall: skinOf(stage, wall(), 'tiled')
		}
		this.clouds = stage.createCanvasTexture(clouds(), 'colour')
	}

	wear(world: World, program: Program, stuff: keyof Skins) {
		const skin = this.skins[stuff]
		world.bind('paint', skin.paint)
		world.bind('height', skin.height)
		program.u2f('uSheet', skin.scale[0], skin.scale[1])
	}

	dispose() {
		this.stage.gl.deleteTexture(this.clouds)
		for (const skin of Record.toEntries(this.skins)) {
			if (Predicate.isNotNullish(skin[1])) {
				this.stage.gl.deleteTexture(skin[1].paint)
				this.stage.gl.deleteTexture(skin[1].height)
			}
		}
	}
}
