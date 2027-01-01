// What each body sounds like instead of the first enemy.
import {Option, Schema} from 'effect'

import type {SoundKind} from './synth.ts'

import {EventName} from '#rules/events.ts'
import type {MoveOf} from '#rules/kinds.ts'
import type {Material} from '#rules/structures.ts'

// What the edge meets, light, heavy and fully loaded.
export type Meets = {readonly full: SoundKind; readonly heavy: SoundKind; readonly light: SoundKind}
// A blow that is heard from its first moment, and the most seconds it takes.
export type Lead = {readonly kind: SoundKind; readonly most: number}
// A body that tears: what gives way, what burns behind it, and the last fibre.
export type Rips = {readonly fire: SoundKind; readonly opens: SoundKind; readonly paper: SoundKind}
// One thing that is heard at once.
export type SayOptions = {
	readonly gain?: number
	// It lands on something: the place answers, and there is always room for it.
	readonly impact?: boolean
	readonly kind: SoundKind
	// However weak the event was, at least this strong.
	readonly least?: number
	// Over the ink world, which muffles the rest.
	readonly over?: boolean
	readonly power?: number
	readonly rate?: number
}

export type Voice<Move extends string = string> = {
	// Of the half of him that is only drawn: what the edge meets there, and how he steps on it.
	readonly drawn: Option.Option<{readonly land: Meets; readonly step: SoundKind}>
	readonly land: Meets
	readonly leads: Partial<Readonly<Record<Move, Lead>>>
	// What is heard as he meets the ground, after the sound of his fall.
	readonly out: Option.Option<SoundKind>
	readonly rips: Option.Option<Rips>
	// By event, instead of what everybody sounds like.
	readonly says: Partial<Readonly<Record<EventName, SoundKind>>>
	// A blow that strikes it, however hard, instead of what the edge meets.
	readonly struck: Option.Option<SoundKind>
	// The warning is already part of the lead and ends at contact.
	readonly warns: boolean
}

export const PLAIN: Voice<never> = {
	drawn: Option.none(),
	land: {full: 'land_cloth_full', heavy: 'land_cloth_heavy', light: 'land_cloth'},
	leads: {},
	out: Option.none(),
	rips: Option.none(),
	says: {},
	struck: Option.none(),
	warns: false
}
export const HERO_VOICE: Voice<MoveOf<'hero'>> = {...PLAIN, struck: Option.some('being_hit')}

export const HALF_VOICE: Voice<MoveOf<'half'>> = {
	...PLAIN,
	drawn: Option.some({
		land: {full: 'land_paper_full', heavy: 'land_paper_heavy', light: 'land_paper'},
		step: 'step_pencil'
	}),
	land: {full: 'land_red_full', heavy: 'land_red_heavy', light: 'land_red'},
	leads: {claw: {kind: 'half_claw', most: 1}, reach: {kind: 'half_reach', most: 0.7}},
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
	}
}

export const CAGED_VOICE: Voice<MoveOf<'caged'>> = {
	...PLAIN,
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
	}
}

export const DOORMAN_VOICE: Voice<MoveOf<'doorman'>> = {
	...PLAIN,
	land: {full: 'land_wood_full', heavy: 'land_wood_heavy', light: 'land_wood'},
	leads: {
		crush: {kind: 'door_lift', most: 0.95},
		drop: {kind: 'door_lift', most: 1.05},
		late: {kind: 'door_lift', most: 1.55},
		slam: {kind: 'door_lift', most: 0.9}
	},
	says: {
		beckon: 'door_lift',
		broken: 'door_broken',
		crack: 'door_crack',
		cut: 'door_swing',
		die: 'door_die',
		stagger: 'door_broken',
		step: 'door_step',
		turn: 'door_turn'
	}
}

export const SENTINEL_VOICE = {
	...PLAIN,
	land: {full: 'land_limestone_full', heavy: 'land_limestone_heavy', light: 'land_limestone'},
	leads: {
		breakwater: {kind: 'sentinel_breakwater', most: 0.9},
		rip: {kind: 'sentinel_rip', most: 0.75},
		rivet: {kind: 'sentinel_rivet', most: 0.6},
		sluice: {kind: 'sentinel_sluice', most: 0.675},
		weight: {kind: 'sentinel_weight', most: 0.825}
	},
	says: {
		broken: 'sentinel_broken',
		cut: 'sentinel_swing',
		die: 'sentinel_die',
		land: 'sentinel_step',
		slam: 'sentinel_slam',
		stagger: 'sentinel_broken',
		step: 'sentinel_step'
	},
	warns: true
} satisfies Voice<MoveOf<'sentinel'>>

export const STALKER_VOICE = {
	...PLAIN,
	land: {full: 'land_fur_full', heavy: 'land_fur_heavy', light: 'land_fur'},
	leads: {
		bound: {kind: 'stalker_bound', most: 0.675},
		broadside: {kind: 'stalker_broadside', most: 0.65},
		close: {kind: 'stalker_close', most: 0.95},
		crossing: {kind: 'stalker_crossing', most: 0.725},
		nail: {kind: 'stalker_nail', most: 0.55}
	},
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
	warns: true
} satisfies Voice<MoveOf<'stalker'>>

export const TORN_VOICE: Voice<MoveOf<'torn'>> = {
	...PLAIN,
	land: {full: 'land_torn_full', heavy: 'land_torn_heavy', light: 'land_torn'},
	leads: {
		line0: {kind: 'torn_turn', most: 0.42},
		line1: {kind: 'torn_turn', most: 0.42},
		sheet: {kind: 'torn_sheet', most: 1.3}
	},
	rips: Option.some({fire: 'torn_fire', opens: 'torn_open', paper: 'torn_tear'}),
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
	}
}

// A hook that finds nothing is heard by whoever threw it, and is no event of the fight.
export type Cue = typeof Cue.Type
const Cue = Schema.Union([EventName, Schema.Literal('dry')])
// What everybody sounds like who has nothing of his own for an event.
export const SAYS: Partial<Readonly<Record<Cue, SayOptions>>> = {
	beckon: {gain: 0.6, kind: 'land_iron', power: 0.8},
	bite: {kind: 'bite'},
	block: {impact: true, kind: 'block'},
	broken: {kind: 'broken'},
	charge: {gain: 0.9, kind: 'charge', power: 1},
	dash: {kind: 'dash'},
	dashend: {kind: 'dashend'},
	die: {kind: 'die', least: 1.1},
	dry: {kind: 'dry'},
	hook: {kind: 'hook'},
	horn: {kind: 'horn', over: true},
	jump: {kind: 'jump'},
	land: {kind: 'land'},
	letgo: {kind: 'letgo'},
	parry: {impact: true, kind: 'parry', least: 1, over: true},
	red: {kind: 'red_warn'},
	scrape: {kind: 'scrape'},
	slam: {kind: 'slam', least: 1.3},
	stagger: {kind: 'broken'},
	white: {kind: 'white_warn'}
}
// By what is under his feet.
export const STEPS = {earth: 'step_grass', sand: 'step_sand', stone: 'step_stone'} as const
// By what a blade meets.
export const WALLS: Readonly<Record<typeof Material.Type, SayOptions>> = {
	clay: {kind: 'land_stone', rate: 1.55},
	cloth: {kind: 'land_cloth'},
	iron: {gain: 0.92, kind: 'land_iron'},
	plant: {kind: 'step_leaves'},
	rope: {kind: 'scrape'},
	stone: {gain: 0.92, kind: 'land_stone'},
	wood: {gain: 1.35, kind: 'step_wood'}
}
