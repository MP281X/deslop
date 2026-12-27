import {Number} from 'effect'

import type {AttackKey, Sign} from './body.ts'

// Steps of the rules in a second, on every machine.
export const HZ = 120
export const DT = 1 / HZ

export function ticksIn(seconds: number) {
	return Math.ceil(seconds * HZ - 0.0001)
}

export const LIGHT = {
	active: 0.075,
	damage: 12,
	lunge: 0.55,
	openDamage: 20,
	reach: 2.25,
	recovery: 0.48,
	whiff: 0.18,
	windup: 0.175
}
export const HEAVY = {
	active: 0.095,
	damage: 30,
	fastWindup: 0.16,
	lunge: 1.2,
	openDamage: 40,
	reach: 2.75,
	recovery: 0.55,
	whiff: 0.2,
	windup: 0.34
}
export const PARRY = {heat: 0.95, longest: 0.2, longestRest: 0.42, shortest: 0.06, shortestRest: 0.24}
export const DODGE = {evades: 0.36, moves: 0.26, rests: 0.08}
export const HURT = {crush: 0.48, stun: 0.34}
// A fallen knight lies, gathers and stands.
export const KO = {lies: 2.5, rises: 0.9}

// Seconds both bodies stand still when a blow lands.
export const STOPS = {blocked: 0.06, fall: 0.141, heavy: 0.124, hurt: 0.082, light: 0.074, parried: 0.083}

export type Attack = {
	readonly active: number
	// Half of the arc it sweeps, so whoever stands beside the target may be met too.
	readonly arc: number
	readonly damage: number
	// So long a dodge leaves it open.
	readonly dodged: number
	readonly knock: number
	readonly lunge: number
	readonly reach: number
	readonly recover: number
	readonly sign: Sign
	readonly warn: number
}

// The old ten blows, cut to the width of the last bridge. Sweeps and the landing can also be jumped.
function gateBlow(sign: Sign, warn: number, active: number, reach: number, arc: number, damage: number) {
	return {
		active,
		arc,
		damage,
		dodged: 1.55,
		knock: damage / 24,
		lunge: 0,
		reach,
		recover: 0.54,
		sign,
		warn
	} satisfies Attack
}

export const ATTACKS: Readonly<Record<AttackKey, Attack>> = {
	arm: gateBlow('red', 0.92, 0.38, 4.6, 3.1, 28),
	crush: gateBlow('red', 0.95, 0.12, 3.5, 0.51, 38),
	drop: gateBlow('red', 1.05, 0.16, 3.8, Math.PI, 32),
	hook: gateBlow('white', 1.55, 0.1, 4.4, 0.85, 31),
	hookSweep: {
		active: 0.38,
		arc: 1.35,
		damage: 24,
		dodged: 0.46,
		knock: 1.05,
		lunge: 0.75,
		reach: 2.5,
		recover: 0.42,
		sign: 'white',
		warn: 0.83
	},
	jab: gateBlow('white', 0.8, 0.12, 4.55, 0.42, 26),
	late: gateBlow('red', 1.55, 0.1, 3.55, 0.49, 39),
	overhead: {
		active: 0.38,
		arc: 0.6,
		damage: 26,
		dodged: 0.48,
		knock: 1.15,
		lunge: 0.85,
		reach: 2.4,
		recover: 0.44,
		sign: 'white',
		warn: 1.12
	},
	redLunge: {
		active: 0.38,
		arc: 0.7,
		damage: 32,
		dodged: 0.68,
		knock: 1.45,
		lunge: 1.45,
		reach: 2.85,
		recover: 0.56,
		sign: 'red',
		warn: 0.97
	},
	shove: gateBlow('white', 0.8, 0.2, 3.1, 0.81, 26),
	slam: gateBlow('red', 0.9, 0.1, 3.5, 0.54, 35),
	slide: gateBlow('red', 0.9, 0.42, 6, 0.37, 35),
	sweep: gateBlow('red', 0.9, 0.26, 3.55, 2.2, 28)
}

// Share of the way through a swing at which its edge arrives: ours, and the enemy's.
export const EDGE = {foe: 0.3, hero: 0.28}

// The enemy holds out longer and rests less the more of us stand against it, so it stays a fight.
export function strengthFor(crowd: number) {
	return 1 + 0.8 * Number.max(0, Number.decrement(crowd))
}
