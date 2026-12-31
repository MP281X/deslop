// What a kind of body is on the page: one entry each, beside its entry in the fight, which gives the order and the names.
import {Option} from 'effect'

import {CAGED_LOOK, DOORMAN_LOOK, FOE_LOOK, HALF_LOOK, HERO_LOOK, PAVING_LOOK, TORN_LOOK} from './looks.ts'
import type {Look} from './looks.ts'

import caged from '#menu/face-caged.webp?url'
import doorman from '#menu/face-doorman.webp?url'
import first from '#menu/face-first.webp?url'
import half from '#menu/face-half.webp?url'
import torn from '#menu/face-torn.webp?url'
import type {EnemyName} from '#rules/kinds.ts'
import {CAGED_VOICE, DOORMAN_VOICE, HALF_VOICE, HERO_VOICE, PLAIN, TORN_VOICE} from '#sound/voices.ts'
import type {Voice} from '#sound/voices.ts'

const PLAINLY = {also: [], edge: Option.none(), lane: Option.none()}

export type Role = {
	// What else has to be here before it can be seen: what it leaves lying, say.
	readonly also: readonly Look[]
	// Metres along its weapon between which that paints, if a handle takes up a part of it.
	readonly edge: Option.Option<{readonly from: number; readonly to: number}>
	// The move whose way is lit before it.
	readonly lane: Option.Option<string>
	readonly look: Look
	readonly voice: Voice
}
export type Enemy = Role & {
	// Its face.
	readonly url: string
	readonly words: readonly string[]
}

export const ROSTER: Readonly<Record<typeof EnemyName.Type, Enemy>> & {readonly hero: Role} = {
	caged: {
		...PLAINLY,
		lane: Option.some('pass'),
		look: CAGED_LOOK,
		url: caged,
		voice: CAGED_VOICE,
		words: ['CAGED', 'LIGHT']
	},
	doorman: {
		...PLAINLY,
		also: [PAVING_LOOK],
		look: DOORMAN_LOOK,
		url: doorman,
		voice: DOORMAN_VOICE,
		words: ['DOORMAN']
	},
	first: {
		...PLAINLY,
		edge: Option.some({from: 0.55, to: 1.5}),
		look: FOE_LOOK,
		url: first,
		voice: PLAIN,
		words: ['FIRST', 'ENEMY']
	},
	half: {...PLAINLY, look: HALF_LOOK, url: half, voice: HALF_VOICE, words: ['HALF', 'DRAWN']},
	hero: {...PLAINLY, edge: Option.some({from: 0.25, to: 1.42}), look: HERO_LOOK, voice: HERO_VOICE},
	torn: {...PLAINLY, look: TORN_LOOK, url: torn, voice: TORN_VOICE, words: ['TORN', 'PAPER']}
}
