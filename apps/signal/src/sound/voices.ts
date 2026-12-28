// What each body sounds like instead of the first enemy.
import {Option} from 'effect'

import type {SoundKind} from './synth.ts'

import type {KindName} from '#rules/body.ts'

// What the edge meets of a coat.
const CLOTH = {full: 'land_cloth_full', heavy: 'land_cloth_heavy', light: 'land_cloth'} as const

// What the edge meets, light, heavy and fully loaded.
export type Meets = {readonly full: SoundKind; readonly heavy: SoundKind; readonly light: SoundKind}

export type Voice = {
	// Of the half of him that is only drawn: what the edge meets there, and how he steps on it.
	readonly drawn: Option.Option<{readonly land: Meets; readonly step: SoundKind}>
	readonly land: Meets
	// Blows that are heard from their first moment, by move, and the most seconds each takes.
	readonly leads: Readonly<Record<string, {readonly kind: SoundKind; readonly most: number}>>
	// What is heard as he meets the ground, after the sound of his fall.
	readonly out: Option.Option<SoundKind>
	readonly says: Readonly<Record<string, SoundKind>>
}

const PLAIN: Voice = {drawn: Option.none(), land: CLOTH, leads: {}, out: Option.none(), says: {}}

const HALF_VOICE: Voice = {
	drawn: Option.some({
		land: {full: 'land_paper_full', heavy: 'land_paper_heavy', light: 'land_paper'},
		step: 'step_pencil'
	}),
	land: {full: 'land_red_full', heavy: 'land_red_heavy', light: 'land_red'},
	leads: {claw: {kind: 'half_claw', most: 1}, reach: {kind: 'half_reach', most: 0.7}},
	out: Option.none(),
	says: {
		beckon: 'step_iron',
		broken: 'half_broken',
		cut: 'half_rake',
		dash: 'half_dash',
		dashend: 'step_iron',
		die: 'half_die',
		down: 'step_iron',
		grasp: 'half_grasp',
		heavy: 'half_rake',
		jump: 'half_dash',
		land: 'step_iron',
		limp: 'half_snap',
		red: 'half_red',
		stagger: 'half_broken',
		step: 'step_iron',
		white: 'half_red'
	}
}

export const VOICES: Readonly<Record<typeof KindName.Type, Voice>> = {
	caged: {
		drawn: Option.none(),
		land: {full: 'land_cage_full', heavy: 'land_cage_heavy', light: 'land_cage'},
		leads: {
			circle: {kind: 'caged_sink', most: 0.56},
			die: {kind: 'caged_dim', most: 0.9},
			dieback: {kind: 'caged_dim_back', most: 0.55},
			pass: {kind: 'caged_pass', most: 2}
		},
		out: Option.some('caged_out'),
		says: {
			beckon: 'scrape',
			broken: 'caged_broken',
			cut: 'caged_swing',
			dash: 'caged_dash',
			dashend: 'step_claw',
			down: 'land_cage_heavy',
			heavy: 'caged_swing',
			jump: 'caged_dash',
			land: 'step_claw',
			red: 'caged_red',
			stagger: 'caged_broken',
			step: 'step_claw',
			white: 'caged_white'
		}
	},
	first: PLAIN,
	half: HALF_VOICE,
	hero: PLAIN
}
