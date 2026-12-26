// The eight masks, by the line of the brow and the cut of the eyes: who a friend is from the front, as their cloak is from behind (`robes.ts`).
import type {Array} from 'effect'

import {Vector3, Vector4} from 'three'

const MASKS: Array.NonEmptyReadonlyArray<Mask> = [
	{crest: [0, 0, 1, 0], cut: [0, 0, 0]},
	// One horn over narrow eyes.
	{crest: [0.075, 0, 0.009, 0.05], cut: [0, -0.45, 0]},
	// Two horns, and eyes that slant up.
	{crest: [0.065, 0.024, 0.008, 0.05], cut: [0.9, 0.2, 0]},
	// Eyes that hang, and a long beak.
	{crest: [0, 0, 1, 0], cut: [-0.9, 0.3, 0.05]},
	// Wide open eyes over a short chin.
	{crest: [0, 0, 1, 0], cut: [0, 1.3, -0.04]},
	// A straight crown over thin eyes.
	{crest: [0.04, 0, 0.06, 0.05], cut: [0, -0.55, -0.02]},
	// Two horns, wide eyes and a long beak.
	{crest: [0.05, 0.024, 0.008, 0.055], cut: [0.3, 1.1, 0.04]},
	// One long horn that points ahead, and eyes that hang.
	{crest: [0.05, 0, 0.009, 0.11], cut: [-0.8, 0.8, 0]}
]

type Mask = {
	// How high the brow rises, how far from the middle, how wide, and how far it leans out: metres.
	readonly crest: readonly [number, number, number, number]
	// How much the eyes slant and open, and how many metres longer the chin is.
	readonly cut: readonly [number, number, number]
}

export function maskUniforms(index: number) {
	const mask = MASKS[index] ?? MASKS[0]
	return {crest: {value: new Vector4(...mask.crest)}, cut: {value: new Vector3(...mask.cut)}}
}
