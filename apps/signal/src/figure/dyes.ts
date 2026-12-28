// The world seat, never the transient draw order, chooses a cloak. A second
// dye distinguishes later seats without making another mesh or material.
import {Array, Number} from 'effect'

import {FRIENDS} from '#rules/wire.ts'

// Ochre, sea blue, moss, violet, pearl and turquoise, in the painter's RGB.
const DYES = [0xff_ce_39, 0x45_9d_ef, 0x91_ce_4b, 0xc2_83_fc, 0xde_df_f0, 0x37_d4_bc] as const
const CLOAKS = Array.makeBy(FRIENDS, seat => ({
	colour: DYES[seat % DYES.length] ?? DYES[0],
	trim: DYES[(seat + Math.floor(Number.increment(seat) / DYES.length)) % DYES.length] ?? DYES[0]
}))

export function cloak(nth: number) {
	return CLOAKS[Number.decrement(nth)] ?? {colour: 0, trim: 0}
}
