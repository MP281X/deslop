// Browser assets only. Enemy order and the names allowed on the wire come from the fight.
import {CAGED_LOOK, DOORMAN_LOOK, FOE_LOOK, HALF_LOOK, HERO_LOOK, TORN_LOOK} from './looks.ts'
import type {Look} from './looks.ts'

import caged from '#menu/face-caged.webp?url'
import doorman from '#menu/face-doorman.webp?url'
import first from '#menu/face-first.webp?url'
import half from '#menu/face-half.webp?url'
import torn from '#menu/face-torn.webp?url'
import type {EnemyName} from '#rules/body.ts'
import {CAGED_VOICE, DOORMAN_VOICE, HALF_VOICE, PLAIN, TORN_VOICE} from '#sound/voices.ts'
import type {Voice} from '#sound/voices.ts'

export type Role = {readonly look: Look; readonly voice: Voice}
export type Enemy = Role & {readonly url: string; readonly words: readonly string[]}

export const ROSTER: Readonly<Record<typeof EnemyName.Type, Enemy>> & {readonly hero: Role} = {
	caged: {look: CAGED_LOOK, url: caged, voice: CAGED_VOICE, words: ['CAGED', 'LIGHT']},
	doorman: {look: DOORMAN_LOOK, url: doorman, voice: DOORMAN_VOICE, words: ['DOORMAN']},
	first: {look: FOE_LOOK, url: first, voice: PLAIN, words: ['FIRST', 'ENEMY']},
	half: {look: HALF_LOOK, url: half, voice: HALF_VOICE, words: ['HALF', 'DRAWN']},
	hero: {look: HERO_LOOK, voice: PLAIN},
	torn: {look: TORN_LOOK, url: torn, voice: TORN_VOICE, words: ['TORN', 'PAPER']}
}
