// The measures of every body and of what it holds. Metres and kilogrammes; +x is the body's left, +z its front. A new
// enemy is one more of these.
import {Option, Record} from 'effect'

import {Vec} from './vector.ts'

const BASE = {
	ankle: 0.09,
	arm: 0.31,
	ball: 0.13,
	chest: 0.15,
	fore: 0.275,
	hand: 0.085,
	head: 0.09,
	heel: 0.055,
	hip: 0.095,
	hipY: -0.03,
	neck: 0.25,
	shin: 0.45,
	shoulder: 0.19,
	shoulderY: 0.2,
	thigh: 0.46,
	toe: 0.075,
	waist: 0.1
}

// In both hands.
const SWORD = {
	balance: 0.42,
	claw: false,
	end: -0.345,
	from: 0.1,
	gap: 0.27,
	gate: false,
	mass: 5,
	one: false,
	reach: 3.4,
	to: 1.42
} satisfies Weapon

export type Weapon = {
	readonly balance: number
	// A hand of iron: it lies in line with the forearm.
	readonly claw: boolean
	readonly end: number
	readonly from: number
	readonly gap: number
	// A door: it carries the hands, and hides who holds it.
	readonly gate: boolean
	readonly mass: number
	// Held in the right hand alone: the left goes where the body wants it.
	readonly one: boolean
	// Metres round him within which a wall can be in its way.
	readonly reach: number
	readonly to: number
}

// A part of the trunk as a segment in its bone and how thick it is for touching.
export type Girth = {readonly a: Vec; readonly b: Vec; readonly radius: number}

// A bar from side to side, so far up its bone.
function bar(x: number, y: number, radius: number) {
	return {a: new Vec(x, y, 0), b: new Vec(-x, y, 0), radius} satisfies Girth
}

function trunkOf(k: number) {
	return [
		bar(0.06 * k, 0, 0.115 * k),
		bar(0.045 * k, 0.07 * k, 0.105 * k),
		bar(0.075 * k, 0.11 * k, 0.12 * k)
	] as const satisfies Build['trunk']
}

export type Place = readonly [number, number]

export type Build = typeof BASE & {
	// A cage for a chest, never into the ground: lying, he lies on it. Its middle in the chest, and half its size.
	readonly cage: Option.Option<{readonly at: Vec; readonly half: Vec}>
	readonly head0: Vec
	readonly head1: Vec
	readonly k: number
	// How uneven its steps are.
	readonly limp: number
	readonly radii: {
		readonly belly: number
		readonly fore: number
		readonly head: number
		readonly hips: number
		readonly ribs: number
		readonly shin: number
		readonly thigh: number
		readonly upper: number
	}
	// Metres others keep from its middle, and when one of the two dashes or lies.
	readonly room: {readonly stands: number; readonly tumbles: number}
	// Half the width of a flat body at hips, belly and chest: it is struck where it is drawn.
	readonly sheet: Option.Option<readonly [number, number, number]>
	// Where its feet are on guard, if not one before the other: left and right.
	readonly stand: Option.Option<readonly [Place, Place]>
	// Its feet are big enough to push aside who lies at them.
	readonly treads: boolean
	// Hips, belly and ribs.
	readonly trunk: readonly [Girth, Girth, Girth]
	readonly weapon: Weapon
	readonly weight: number
}

// What another body leaves out is as it is with him.
export const HERO: Build = {
	...BASE,
	cage: Option.none(),
	head0: new Vec(0, 0.02, 0.05),
	head1: new Vec(0, 0.11, 0.01),
	k: 1,
	limp: 0,
	radii: {belly: 0.09, fore: 0.075, head: 0.13, hips: 0.115, ribs: 0.12, shin: 0.085, thigh: 0.065, upper: 0.045},
	room: {stands: 1.15, tumbles: 0.8},
	sheet: Option.none(),
	stand: Option.none(),
	treads: false,
	trunk: trunkOf(1),
	weapon: SWORD,
	weight: 82
}
export const FOE: Build = {
	...HERO,
	...Record.map(BASE, size => size * 1.14),
	arm: 0.385,
	fore: 0.335,
	head0: new Vec(0, 0.2, 0.02),
	head1: new Vec(0, 0.27, -0.01),
	k: 1.14,
	radii: {belly: 0.12, fore: 0.085, head: 0.15, hips: 0.13, ribs: 0.14, shin: 0.075, thigh: 0.08, upper: 0.095},
	shoulder: 0.235,
	trunk: trunkOf(1.14),
	weapon: {...SWORD, balance: 0.6, end: -0.42, from: 0.16, gap: 0.46, mass: 7, to: 1.5},
	weight: 120
}

export const CAGED: Build = {
	...FOE,
	arm: 0.42,
	ball: 0.25,
	cage: Option.some({at: new Vec(0, 0.008, 0.044), half: new Vec(0.345, 0.385, 0.335)}),
	chest: 0.165,
	fore: 0.42,
	head0: new Vec(0, 0.04, 0.1),
	head1: new Vec(0, 0.12, 0.02),
	heel: 0.13,
	hip: 0.1,
	radii: {...FOE.radii, head: 0.17, ribs: 0.32},
	shin: 0.54,
	shoulder: 0.35,
	thigh: 0.54,
	toe: 0.005,
	trunk: [FOE.trunk[0], FOE.trunk[1], {a: new Vec(0, -0.05, 0.04), b: new Vec(0, 0.06, 0.04), radius: 0.32}],
	waist: 0.11,
	weapon: {...SWORD, balance: 0.5, end: -0.18, from: 0.12, gap: 0, mass: 4, one: true, to: 1.45},
	weight: 96
}

// Its right arm is iron and ends in a claw, which is its weapon; the left one is only drawn and can be drawn longer.
export const HALF: Build = {
	...FOE,
	arm: 0.5,
	cage: Option.some({at: new Vec(-0.56, 0.22, -0.01), half: new Vec(0.29, 0.28, 0.37)}),
	chest: 0.195,
	fore: 0.5,
	hand: 0.14,
	head: 0.11,
	head0: new Vec(0, 0.02, 0.03),
	head1: new Vec(0, 0.24, 0.01),
	hip: 0.17,
	limp: 0.36,
	neck: 0.31,
	radii: {...FOE.radii, belly: 0.18, head: 0.15, hips: 0.19, ribs: 0.24},
	shin: 0.6,
	shoulder: 0.47,
	shoulderY: 0.25,
	stand: Option.some([
		[0.36, 0.18],
		[-0.36, -0.2]
	]),
	thigh: 0.6,
	trunk: [
		{...FOE.trunk[0], radius: 0.16},
		{...FOE.trunk[1], radius: 0.15},
		{...FOE.trunk[2], radius: 0.21}
	],
	waist: 0.125,
	weapon: {...SWORD, balance: 0.05, claw: true, end: 0, from: -0.5, gap: 0, mass: 6, one: true, to: 0.46},
	weight: 150
}

// Torn paper: one sheet from hood to hem, and one arm with the sword.
export const TORN: Build = {
	...FOE,
	arm: 0.42,
	chest: 0.17,
	fore: 0.42,
	head: 0.11,
	hip: 0.12,
	neck: 0.3,
	radii: {...FOE.radii, belly: 0.1, hips: 0.1, ribs: 0.1, shin: 0.1, thigh: 0.1},
	sheet: Option.some([0.7, 0.62, 0.5]),
	shin: 0.52,
	shoulder: 0.34,
	thigh: 0.52,
	waist: 0.11,
	weapon: CAGED.weapon,
	weight: 90
}

// The Doorman, more than four metres high, with the door he guarded.
export const DOORMAN: Build = {
	...FOE,
	ankle: 0.2,
	arm: 0.92,
	ball: 0.3,
	cage: Option.some({at: new Vec(0, 0.26, 0), half: new Vec(0.86, 0.5, 0.42)}),
	chest: 0.38,
	fore: 0.92,
	hand: 0.28,
	head: 0.2,
	head0: new Vec(0, 0.28, 0.03),
	head1: new Vec(0, 0.79, 0.01),
	heel: 0.12,
	hip: 0.36,
	hipY: -0.065,
	k: 2.17,
	neck: 0.6,
	radii: {belly: 0.44, fore: 0.19, head: 0.35, hips: 0.43, ribs: 0.5, shin: 0.24, thigh: 0.22, upper: 0.19},
	room: {stands: 1.35, tumbles: 1.35},
	shin: 1,
	shoulder: 0.8,
	shoulderY: 0.46,
	stand: Option.some([
		[0.29, 0.1],
		[-0.3, -0.05]
	]),
	thigh: 1,
	toe: 0.17,
	treads: true,
	trunk: [bar(0.06 * 2.17, 0, 0.4), bar(0.045 * 2.17, 0.07 * 2.17, 0.41), bar(0.075 * 2.17, 0.11 * 2.17, 0.47)],
	waist: 0.25,
	weapon: {...SWORD, balance: 0, end: -1.4, from: -1.4, gap: 0, gate: true, mass: 40, reach: 5, to: 1.4},
	weight: 510
}

const WEAPON = {...FOE.weapon, end: 0, from: 0, gap: 0, one: true, to: 1}
function girth(x: number, z: number, radius: number) {
	return {a: new Vec(x, 0, z), b: new Vec(-x, 0, -z), radius}
}

export const SENTINEL: Build = {
	...FOE,
	ankle: 0.26,
	arm: 1.3,
	ball: 0.36,
	chest: 0.6,
	fore: 1.8,
	head0: new Vec(-0.27, 0, 0),
	head1: new Vec(0.36, 0, 0),
	hip: 0.58,
	hipY: 0,
	k: 2.26,
	neck: 0.8,
	radii: {belly: 0.31, fore: 0.32, head: 0.29, hips: 0.42, ribs: 0.55, shin: 0.4, thigh: 0.37, upper: 0.31},
	shin: 0.84,
	shoulder: 1.2,
	shoulderY: 0.55,
	stand: Option.some([
		[0.58, 0.35],
		[-0.58, 0.35]
	]),
	thigh: 0.9,
	trunk: [girth(0.51, 0, 0.4), girth(0, 0, 0.3), girth(0.81, 0, 0.49)],
	waist: 0.4,
	weapon: {...WEAPON, mass: 90},
	weight: 1300
}
export const STALKER: Build = {
	...FOE,
	ankle: 0.13,
	arm: 0.55,
	fore: 0.83,
	head0: new Vec(0, 0, 0),
	head1: new Vec(0, -0.05, 0.59),
	hip: 0.35,
	hipY: 0,
	k: 1.09,
	radii: {belly: 0.31, fore: 0.16, head: 0.26, hips: 0.41, ribs: 0.42, shin: 0.17, thigh: 0.31, upper: 0.24},
	shin: 0.86,
	shoulder: 0.38,
	shoulderY: 0,
	stand: Option.some([
		[0.42, -0.9],
		[-0.42, -0.9]
	]),
	thigh: 0.67,
	trunk: [girth(0.16, 0.18, 0.38), girth(0, 0.39, 0.29), girth(0, 0.3, 0.43)],
	weapon: WEAPON,
	weight: 260
}
