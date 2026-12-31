// What a kind of body is on the page: one entry each, beside its entry in the fight, which gives the order and the names.
import {Option} from 'effect'

import {CAGED_LOOK, DOORMAN_LOOK, FOE_LOOK, HALF_LOOK, HERO_LOOK, PAVING_LOOK, TORN_LOOK} from './looks.ts'
import type {Look} from './looks.ts'

import caged from '#menu/face-caged.webp?url'
import doorman from '#menu/face-doorman.webp?url'
import first from '#menu/face-first.webp?url'
import half from '#menu/face-half.webp?url'
import torn from '#menu/face-torn.webp?url'
import type {Range} from '#paint/values.ts'
import type {EnemyName, KindName, MoveOf} from '#rules/kinds.ts'
import {CAGED_VOICE, DOORMAN_VOICE, HALF_VOICE, HERO_VOICE, PLAIN, TORN_VOICE} from '#sound/voices.ts'
import type {Voice} from '#sound/voices.ts'

export type Role<Name extends KindName = KindName> = {
	// What else has to be here before it can be seen: what it leaves lying, say.
	readonly also: readonly Look[]
	// The light in its head, from half its life on.
	readonly burns: boolean
	// Embers fly out of its tear.
	readonly embers: boolean
	// The move on whose way its light runs ahead of it, and its point drags behind.
	readonly lane: Option.Option<MoveOf<Name>>
	readonly look: Look
	// Its shadow is where it will drop.
	readonly shadow: boolean
	// The ground it broke mends once nobody like it is there.
	readonly shatters: boolean
	// Along its weapon, between which it paints.
	readonly span: Range
	readonly voice: Voice<MoveOf<Name>>
}
export type Enemy<Name extends KindName = KindName> = Role<Name> & {
	// Its face.
	readonly url: string
	readonly words: readonly string[]
}

// What nothing is said of, nobody has.
const BARE = {also: [], burns: false, embers: false, lane: Option.none(), shadow: false, shatters: false}
export const ROSTER: {readonly [Name in typeof EnemyName.Type]: Enemy<Name>} & {readonly hero: Role<'hero'>} = {
	caged: {
		...BARE,
		lane: Option.some('pass'),
		look: CAGED_LOOK,
		span: {from: 0.12, to: 1.45},
		url: caged,
		voice: CAGED_VOICE,
		words: ['CAGED', 'LIGHT']
	},
	doorman: {
		...BARE,
		also: [PAVING_LOOK],
		burns: true,
		look: DOORMAN_LOOK,
		shatters: true,
		span: {from: -1.4, to: 1.4},
		url: doorman,
		voice: DOORMAN_VOICE,
		words: ['DOORMAN']
	},
	first: {...BARE, look: FOE_LOOK, span: {from: 0.55, to: 1.5}, url: first, voice: PLAIN, words: ['FIRST', 'ENEMY']},
	half: {
		...BARE,
		look: HALF_LOOK,
		span: {from: -0.5, to: 0.46},
		url: half,
		voice: HALF_VOICE,
		words: ['HALF', 'DRAWN']
	},
	hero: {...BARE, look: HERO_LOOK, span: {from: 0.25, to: 1.42}, voice: HERO_VOICE},
	torn: {
		...BARE,
		embers: true,
		look: TORN_LOOK,
		shadow: true,
		span: {from: 0.12, to: 1.45},
		url: torn,
		voice: TORN_VOICE,
		words: ['TORN', 'PAPER']
	}
}
