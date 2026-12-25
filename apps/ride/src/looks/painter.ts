// The programs that draw, the shared words and the painted sheets: what everybody who draws himself is handed.
import {Record, Schema, String} from 'effect'

import {DANGER_FS, DANGER_VS} from './danger.ts'
import {DROPS_FS, DROPS_VS, MARKS_FS, MARKS_VS} from './marks.ts'
import {BLUR_FS, FLAT_VS, LAST_FS, SHADE_FS, SHINE_FS, SOFT_FS} from './passes.ts'
import {BLADE_FS, BLADE_VS, LEAF_FS, LEAF_SHADOW_VS, LEAF_VS, PUFF_FS, PUFF_VS, WIND_FS, WIND_VS} from './scatter.ts'
import {Sheets} from './sheets.ts'
import {RAIN_FS, RAIN_VS, SKY_FS, SKY_VS} from './sky.ts'
import {Program} from './stage.ts'
import type {Mat4, Stage} from './stage.ts'
import {
	BONED_SHADOW_VS,
	BONED_VS,
	HULL_FS,
	HULL_VS,
	NOTHING_FS,
	SHAPE_FS,
	STILL_SHADOW_VS,
	STILL_VS,
	STROKE_FS,
	strokeVs,
	surfaceFs
} from './surface.ts'
import {World} from './world.ts'

import {BRUSH_FS, BRUSH_VS} from '#rig/brush.ts'

const SOURCES = {
	blade: [BLADE_VS, BLADE_FS],
	blur: [FLAT_VS, BLUR_FS],
	brush: [BRUSH_VS, BRUSH_FS],
	danger: [DANGER_VS, DANGER_FS],
	drops: [DROPS_VS, DROPS_FS],
	glow: [STILL_VS, surfaceFs('glow')],
	glowBoned: [BONED_VS, surfaceFs('glow')],
	ground: [STILL_VS, surfaceFs('ground')],
	hull: [HULL_VS, HULL_FS],
	last: [FLAT_VS, LAST_FS],
	leaf: [LEAF_VS, LEAF_FS],
	leafShadow: [LEAF_SHADOW_VS, NOTHING_FS],
	marks: [MARKS_VS, MARKS_FS],
	person: [BONED_VS, surfaceFs('person')],
	puff: [PUFF_VS, PUFF_FS],
	rain: [RAIN_VS, RAIN_FS],
	shade: [FLAT_VS, SHADE_FS],
	shadow: [STILL_SHADOW_VS, NOTHING_FS],
	shadowBoned: [BONED_SHADOW_VS, NOTHING_FS],
	shape: [STILL_VS, SHAPE_FS],
	shapeBoned: [BONED_VS, SHAPE_FS],
	shine: [FLAT_VS, SHINE_FS],
	sky: [SKY_VS, SKY_FS],
	soft: [FLAT_VS, SOFT_FS],
	solid: [STILL_VS, surfaceFs('solid')],
	stroke: [strokeVs('still', 'solid'), STROKE_FS],
	strokeBoned: [strokeVs('boned', 'person'), STROKE_FS],
	wind: [WIND_VS, WIND_FS]
} as const

export type Brush = typeof Brush.Type
export const Brush = Schema.Literals(Record.keys(SOURCES))

// Who draws himself: his shadow, which way he looks, his colours, and the pen round them.
export type Drawn = {
	readonly colour: (painter: Painter) => void
	readonly ink: (painter: Painter) => void
	// What is drawn over everything solid, once, in the picture and not in its mirrors.
	readonly over: (painter: Painter) => void
	readonly shadow: (painter: Painter, from: Mat4) => void
	readonly shape: (painter: Painter, turn: Mat4) => void
}

export class Painter {
	readonly stage: Stage
	readonly world: World
	readonly sheets: Sheets
	private readonly programs: Readonly<Record<Brush, Program>>

	constructor(stage: Stage) {
		this.stage = stage
		this.world = new World(stage.gl)
		// Started before the sheets are painted, so that the card works while the pen does.
		this.programs = Record.map(SOURCES, source => this.program(source[0], source[1]))
		this.sheets = new Sheets(stage)
	}

	program(vertex: string, fragment: string) {
		return new Program(this.stage.gl, vertex, fragment, String.takeRight(vertex, 60), linked => {
			this.world.join(linked)
		})
	}

	// Waits for every program before the first picture: one that is first needed in the fight would stop it there.
	settle() {
		for (const entry of Record.toEntries(this.programs)) entry[1].use()
	}

	take(brush: Brush) {
		const program = this.programs[brush]
		program.use()
		return program
	}

	dispose() {
		for (const entry of Record.toEntries(this.programs)) entry[1].dispose()
		this.sheets.dispose()
		this.world.dispose()
	}
}
