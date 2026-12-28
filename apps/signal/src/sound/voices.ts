// What each body sounds like instead of the first enemy.
import {Option} from 'effect'

import type {SoundKind} from './synth.ts'

import type {KindName} from '#rules/body.ts'

// What the edge meets of a coat.
const CLOTH = {full: 'land_cloth_full', heavy: 'land_cloth_heavy', light: 'land_cloth'} as const

export type Voice = {
	// What the edge meets, light, heavy and fully loaded.
	readonly land: {readonly full: SoundKind; readonly heavy: SoundKind; readonly light: SoundKind}
	// Blows that are heard from their first moment, by move, and the most seconds each takes.
	readonly leads: Readonly<Record<string, {readonly kind: SoundKind; readonly most: number}>>
	// What is heard as he meets the ground, after the sound of his fall.
	readonly out: Option.Option<SoundKind>
	readonly says: Readonly<Record<string, SoundKind>>
}

export const VOICES: Readonly<Record<typeof KindName.Type, Voice>> = {
	caged: {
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
	first: {land: CLOTH, leads: {}, out: Option.none(), says: {}},
	hero: {land: CLOTH, leads: {}, out: Option.none(), says: {}}
}
