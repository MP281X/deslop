// Great dunes that lie across the way at a slant, now to the left, now to the right. Slide along the falling side and it carries you as long as you stay on it.
import {BARE} from './land.ts'
import type {Land} from './land.ts'

import {colours} from '#rig/colours.ts'
import {smooth} from '#rig/space.ts'
import {VariantId} from '#room/contract.ts'

// How high they are, how far apart, how much of each falls, how slanted they lie and how soon that turns.
const DUNE = {falls: 0.6, high: 19, long: 102, slant: 1.8, turns: 150} as const

function slant(u: number) {
	return DUNE.slant * Math.sin((u / DUNE.turns) * Math.PI + 0.35)
}

function place(x: number, u: number) {
	const waves = (u + 44 * Math.tanh(x / 44) * slant(u)) / DUNE.long + 0.02
	return waves - Math.floor(waves)
}

// A long falling side, a short rise.
function wave(at: number) {
	return at < DUNE.falls
		? (1 + Math.cos((at / DUNE.falls) * Math.PI)) / 2
		: (1 - Math.cos(((at - DUNE.falls) / (1 - DUNE.falls)) * Math.PI)) / 2
}

export const dunes: Land = {
	brief: 204,
	fall: 0,
	grass: [0.55, 0.05, 0.15],
	grows: {close: 0.12, floats: 0.16, kinds: ['stone0', 'stone1']},
	id: VariantId.make('dunes'),
	lay: chance => {
		const phase = chance(1) * 6
		return {
			...BARE,
			line: (x, u) => (slant(u + 25) > 0 === place(x, u + 22) < DUNE.falls ? -30 : 30),
			shape: (x, u) =>
				1 + DUNE.high * wave(place(x, u)) + smooth(40, 120, Math.abs(x)) * (14 + 10 * Math.sin((u + x) * 0.03 + phase))
		}
	},
	long: 490,
	name: 'Dunes',
	paint: colours(
		'#8a4a3a #a85f3c #c97f42 #e6a64e #f6c96a #ffe39a #c72629 #e6522e #801a24 #eb5c33 #543338 #d13d24 #c97f42 #ed8024'
	),
	sky: colours(
		// oxlint-disable-next-line @deslop/lint/no-blue -- the sky is a painting, no colour of the interface
		'#0d5c80 #1a7899 #3d9cb0 #8fcfcc #fce8b8 #fff5d6 #ffd9a3 #e0b8ad #8c94ad #527394 #9e6b6b #804c57 #c28f75 #add6d6'
	),
	steep: [1.3, 1.75],
	wide: 36
}
