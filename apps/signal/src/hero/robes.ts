// The cloak a friend is told by, from behind and in a crowd: one colour for every seat, painted with what each world paints with. My own stays teal, and none comes near that, the enemy or a warning.
import {Array, Function, Number, Option, Record, pipe} from 'effect'

import {Color, Vector4} from 'three'

import type {Drawing} from '#stage/drawing.ts'

// The harbour's navy is lighter: its enemy is black.
const COLOURS: Record<Drawing['hand'], readonly string[]> = {
	foundry: ['#2560f2', '#ecd02c', '#ee4f9f', '#5f9c1f', '#5a1ac6', '#161d52', '#b299ff', '#857a70'],
	garden: ['#2560f2', '#ecd02c', '#ee4f9f', '#5f9c1f', '#5a1ac6', '#1a2468', '#b299ff', '#857a70'],
	harbour: ['#2560f2', '#ecd02c', '#ee4f9f', '#5f9c1f', '#5a1ac6', '#2b3a86', '#b299ff', '#857a70']
}

// Red, green, blue, and whether it is dyed at all.
const TEAL = new Vector4(0, 0, 0, 0)
const ROBES = Record.map(COLOURS, colours =>
	Array.map(colours, colour => {
		const paint = new Color().setStyle(colour, 'srgb-linear')
		return new Vector4(paint.r, paint.g, paint.b, 1)
	})
)

export function robeOf(hand: Drawing['hand'], seat: Option.Option<number>) {
	return pipe(
		seat,
		Option.flatMap(id => Array.get(ROBES[hand], Number.decrement(id))),
		Option.getOrElse(Function.constant(TEAL))
	)
}
