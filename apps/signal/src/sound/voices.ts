// What each body sounds like instead of the first enemy.
import {Option} from 'effect'

import type {SoundKind} from './synth.ts'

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
	// A blow that strikes it, however hard, instead of what the edge meets.
	readonly struck: Option.Option<SoundKind>
	readonly warns: boolean
}

export const PLAIN: Voice = {
	drawn: Option.none(),
	land: CLOTH,
	leads: {},
	out: Option.none(),
	says: {},
	struck: Option.none(),
	warns: false
}
export const HERO_VOICE: Voice = {...PLAIN, struck: Option.some('being_hit')}

export const HALF_VOICE: Voice = {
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
		grasp: 'half_grasp',
		jump: 'half_dash',
		land: 'step_iron',
		limp: 'half_snap',
		red: 'half_red',
		stagger: 'half_broken',
		step: 'step_iron',
		white: 'half_red'
	},
	struck: Option.none(),
	warns: false
}

export const CAGED_VOICE: Voice = {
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
		jump: 'caged_dash',
		land: 'step_claw',
		red: 'caged_red',
		stagger: 'caged_broken',
		step: 'step_claw',
		white: 'caged_white'
	},
	struck: Option.none(),
	warns: false
}

export const DOORMAN_VOICE: Voice = {
	drawn: Option.none(),
	land: {full: 'land_wood_full', heavy: 'land_wood_heavy', light: 'land_wood'},
	leads: {
		crush: {kind: 'door_lift', most: 0.95},
		drop: {kind: 'door_lift', most: 1.05},
		late: {kind: 'door_lift', most: 1.55},
		slam: {kind: 'door_lift', most: 0.9}
	},
	out: Option.none(),
	says: {
		beckon: 'door_lift',
		broken: 'door_broken',
		crack: 'door_crack',
		cut: 'door_swing',
		die: 'door_die',
		stagger: 'door_broken',
		step: 'door_step',
		turn: 'door_turn'
	},
	struck: Option.none(),
	warns: false
}

export const TORN_VOICE: Voice = {
	drawn: Option.none(),
	land: {full: 'land_torn_full', heavy: 'land_torn_heavy', light: 'land_torn'},
	leads: {
		line0: {kind: 'torn_turn', most: 0.42},
		line1: {kind: 'torn_turn', most: 0.42},
		sheet: {kind: 'torn_sheet', most: 1.3}
	},
	out: Option.none(),
	says: {
		beckon: 'torn_turn',
		broken: 'torn_broken',
		cut: 'torn_cut',
		dash: 'torn_slide',
		dashend: 'torn_slide',
		die: 'torn_die',
		flop: 'torn_flop',
		jump: 'torn_slide',
		land: 'torn_slide',
		red: 'torn_red',
		stagger: 'torn_broken',
		step: 'torn_slide',
		through: 'torn_through',
		white: 'torn_white'
	},
	struck: Option.none(),
	warns: false
}

export const SENTINEL_VOICE: Voice = {
	drawn: Option.none(),
	land: {full: 'land_limestone_full', heavy: 'land_limestone_heavy', light: 'land_limestone'},
	leads: {
		breakwater: {kind: 'sentinel_breakwater', most: 0.9},
		rip: {kind: 'sentinel_rip', most: 0.75},
		rivet: {kind: 'sentinel_rivet', most: 0.6},
		sluice: {kind: 'sentinel_sluice', most: 0.675},
		weight: {kind: 'sentinel_weight', most: 0.825}
	},
	out: Option.none(),
	says: {
		broken: 'sentinel_broken',
		cut: 'sentinel_swing',
		die: 'sentinel_die',
		land: 'sentinel_step',
		slam: 'sentinel_slam',
		stagger: 'sentinel_broken',
		step: 'sentinel_step'
	},
	struck: Option.none(),
	warns: true
}

export const STALKER_VOICE: Voice = {
	drawn: Option.none(),
	land: {full: 'land_fur_full', heavy: 'land_fur_heavy', light: 'land_fur'},
	leads: {
		bound: {kind: 'stalker_bound', most: 0.675},
		broadside: {kind: 'stalker_broadside', most: 0.65},
		close: {kind: 'stalker_close', most: 0.95},
		crossing: {kind: 'stalker_crossing', most: 0.725},
		nail: {kind: 'stalker_nail', most: 0.55}
	},
	out: Option.none(),
	says: {
		beckon: 'stalker_step',
		broken: 'stalker_broken',
		cut: 'stalker_swing',
		dash: 'stalker_spring',
		dashend: 'stalker_step',
		die: 'stalker_die',
		jump: 'stalker_spring',
		land: 'stalker_land',
		slam: 'stalker_land',
		stagger: 'stalker_broken',
		step: 'stalker_step'
	},
	struck: Option.none(),
	warns: true
}
