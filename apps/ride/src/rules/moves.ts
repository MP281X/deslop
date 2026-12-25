// Single table of player move timings and three-button context actions (easy to swap when feel prototypes settle).
import {Schema} from 'effect'

import {MoveKind} from '#room/shared.ts'

// oxlint-disable-next-line @deslop/lint/no-barrel-module -- External caller sim.ts imports MoveKind from this module.
export {MoveKind}

export type ActionKind = typeof ActionKind.Type
export const ActionKind = Schema.Literals(['light', 'heavy', 'dodge', 'jump', 'rope', 'take'])

export type MoveSpec = {
	readonly air: boolean
	readonly dmg: number
	readonly end: number
	readonly next: number
	readonly on: readonly [number, number]
	// oxlint-disable-next-line @deslop/lint/absence-is-option -- External caller sim.ts reads optional MoveSpec.then directly.
	readonly then?: MoveKind
	readonly w: number
}

export const MOVES: Readonly<Record<MoveKind, MoveSpec>> = {
	air: {
		air: true,
		dmg: 30,
		end: 0.32,
		next: 0.2,
		on: [0.045, 0.16],
		// oxlint-disable-next-line unicorn/no-thenable -- MoveSpec.then names the follow-up move key read by sim.ts.
		then: 'air2',
		w: 0.35
	},
	air2: {
		air: true,
		dmg: 30,
		end: 0.32,
		next: 0.2,
		on: [0.045, 0.16],
		// oxlint-disable-next-line unicorn/no-thenable -- MoveSpec.then names the follow-up move key read by sim.ts.
		then: 'air3',
		w: 0.35
	},
	air3: {
		air: true,
		dmg: 30,
		end: 0.32,
		next: 0.2,
		on: [0.045, 0.16],
		// oxlint-disable-next-line unicorn/no-thenable -- MoveSpec.then names the follow-up move key read by sim.ts.
		then: 'air',
		w: 0.45
	},
	l1: {
		air: false,
		dmg: 30,
		end: 0.42,
		next: 0.24,
		on: [0.045, 0.14],
		// oxlint-disable-next-line unicorn/no-thenable -- MoveSpec.then names the follow-up move key read by sim.ts.
		then: 'l2',
		w: 0.15
	},
	l2: {
		air: false,
		dmg: 30,
		end: 0.42,
		next: 0.25,
		on: [0.045, 0.14],
		// oxlint-disable-next-line unicorn/no-thenable -- MoveSpec.then names the follow-up move key read by sim.ts.
		then: 'l3',
		w: 0.2
	},
	l3: {
		air: false,
		dmg: 60,
		end: 0.62,
		next: 0.42,
		on: [0.12, 0.23],
		// oxlint-disable-next-line unicorn/no-thenable -- MoveSpec.then names the follow-up move key read by sim.ts.
		then: 'l1',
		w: 0.7
	},
	plunge: {air: true, dmg: 30, end: 9, next: 9, on: [0.1, 9], w: 0.6},
	rise: {air: false, dmg: 30, end: 0.42, next: 0.26, on: [0.09, 0.24], w: 0.8}
}

// Three-button context table used across keyboard/mouse, controller, and touch.
type ButtonBinding = {readonly tap: ActionKind}
type HoldButtonBinding = {readonly hold: ActionKind; readonly tap: ActionKind}

export const THREE_BUTTONS: {
	readonly dodge: ButtonBinding
	readonly hit: HoldButtonBinding
	readonly jump: ButtonBinding
} = {dodge: {tap: 'dodge'}, hit: {hold: 'heavy', tap: 'light'}, jump: {tap: 'jump'}}
