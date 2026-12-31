// What a kind of body is on the page: one entry each, beside its entry in the fight, which gives the order and the names.
import {
	CAGED_LOOK,
	DOORMAN_LOOK,
	FOE_LOOK,
	HALF_LOOK,
	HERO_LOOK,
	PAVING_LOOK,
	SENTINEL_LOOK,
	STALKER_LOOK,
	TORN_LOOK
} from './looks.ts'
import type {Look} from './looks.ts'

import caged from '#menu/face-caged.webp?url'
import doorman from '#menu/face-doorman.webp?url'
import first from '#menu/face-first.webp?url'
import half from '#menu/face-half.webp?url'
import sentinel from '#menu/face-sentinel.svg?url'
import stalker from '#menu/face-stalker.svg?url'
import torn from '#menu/face-torn.webp?url'
import type {EnemyName} from '#rules/kinds.ts'
import {
	CAGED_VOICE,
	DOORMAN_VOICE,
	HALF_VOICE,
	HERO_VOICE,
	PLAIN,
	SENTINEL_VOICE,
	STALKER_VOICE,
	TORN_VOICE
} from '#sound/voices.ts'
import type {Voice} from '#sound/voices.ts'

export type Role = {
	// What else has to be here before it can be seen: what it leaves lying, say.
	readonly also: readonly Look[]
	readonly look: Look
	readonly voice: Voice
}
export type Enemy = Role & {
	// Its face.
	readonly url: string
	readonly words: readonly string[]
}

export const ROSTER: Readonly<Record<typeof EnemyName.Type, Enemy>> & {readonly hero: Role} = {
	caged: {also: [], look: CAGED_LOOK, url: caged, voice: CAGED_VOICE, words: ['CAGED', 'LIGHT']},
	doorman: {also: [PAVING_LOOK], look: DOORMAN_LOOK, url: doorman, voice: DOORMAN_VOICE, words: ['DOORMAN']},
	first: {also: [], look: FOE_LOOK, url: first, voice: PLAIN, words: ['FIRST', 'ENEMY']},
	half: {also: [], look: HALF_LOOK, url: half, voice: HALF_VOICE, words: ['HALF', 'DRAWN']},
	hero: {also: [], look: HERO_LOOK, voice: HERO_VOICE},
	sentinel: {also: [], look: SENTINEL_LOOK, url: sentinel, voice: SENTINEL_VOICE, words: ['FALLS', 'SENTINEL']},
	stalker: {also: [], look: STALKER_LOOK, url: stalker, voice: STALKER_VOICE, words: ['ALPINE', 'STALKER']},
	torn: {also: [], look: TORN_LOOK, url: torn, voice: TORN_VOICE, words: ['TORN', 'PAPER']}
}
