// What a kind of body is on the page: one entry each, beside its entry in the fight, which gives the order and the names.
import {Option} from 'effect'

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
import type {Range} from '#paint/values.ts'
import type {EnemyName, KindName, MoveOf} from '#rules/kinds.ts'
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

// How the edge of a boss's ground is torn: common.wgsl names them.
const RIM = {claws: 2, courses: 1, torn: 0} as const

export type Role<Name extends KindName = KindName> = {
	// What else has to be here before it can be seen: what it leaves lying, say.
	readonly also: readonly Look[]
	// The light in its head, from half its life on.
	readonly burns: boolean
	readonly drips: boolean
	// Embers fly out of its tear.
	readonly embers: boolean
	// The move on whose way its light runs ahead of it, and its point drags behind.
	readonly lane: Option.Option<MoveOf<Name>>
	readonly look: Look
	readonly rim: number
	// Its shadow is where it will drop.
	readonly shadow: boolean
	// The ground it broke mends once nobody like it is there.
	readonly shatters: boolean
	readonly size: number
	// Along its weapon, between which it paints. Without one it strikes with its own body.
	readonly span: Option.Option<Range>
	readonly track: Option.Option<{claws: number; long: number; wide: number}>
	readonly voice: Voice<MoveOf<Name>>
}
export type Enemy<Name extends KindName = KindName> = Role<Name> & {
	// Its face.
	readonly url: string
	readonly words: readonly string[]
}

// What nothing is said of, nobody has.
const BARE = {
	also: [],
	burns: false,
	drips: false,
	embers: false,
	lane: Option.none(),
	rim: RIM.torn,
	shadow: false,
	shatters: false,
	size: 1,
	track: Option.none()
}
export const ROSTER: {readonly [Name in typeof EnemyName.Type]: Enemy<Name>} & {readonly hero: Role<'hero'>} = {
	caged: {
		...BARE,
		lane: Option.some('pass'),
		look: CAGED_LOOK,
		span: Option.some({from: 0.12, to: 1.45}),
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
		span: Option.some({from: -1.4, to: 1.4}),
		url: doorman,
		voice: DOORMAN_VOICE,
		words: ['DOORMAN']
	},
	first: {
		...BARE,
		look: FOE_LOOK,
		span: Option.some({from: 0.55, to: 1.5}),
		url: first,
		voice: PLAIN,
		words: ['FIRST', 'ENEMY']
	},
	half: {
		...BARE,
		look: HALF_LOOK,
		span: Option.some({from: -0.5, to: 0.46}),
		url: half,
		voice: HALF_VOICE,
		words: ['HALF', 'DRAWN']
	},
	hero: {
		...BARE,
		look: HERO_LOOK,
		span: Option.some({from: 0.25, to: 1.42}),
		track: Option.some({claws: 0, long: 0.13, wide: 0.05}),
		voice: HERO_VOICE
	},
	sentinel: {
		...BARE,
		drips: true,
		look: SENTINEL_LOOK,
		rim: RIM.courses,
		size: 2.3,
		span: Option.none(),
		track: Option.some({claws: 0, long: 0.3, wide: 0.17}),
		url: sentinel,
		voice: SENTINEL_VOICE,
		words: ['FALLS', 'SENTINEL']
	},
	stalker: {
		...BARE,
		look: STALKER_LOOK,
		rim: RIM.claws,
		size: 1.5,
		span: Option.none(),
		track: Option.some({claws: 3, long: 0.12, wide: 0.075}),
		url: stalker,
		voice: STALKER_VOICE,
		words: ['ALPINE', 'STALKER']
	},
	torn: {
		...BARE,
		embers: true,
		look: TORN_LOOK,
		shadow: true,
		span: Option.some({from: 0.12, to: 1.45}),
		url: torn,
		voice: TORN_VOICE,
		words: ['TORN', 'PAPER']
	}
}
