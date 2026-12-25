import {Function, Option} from 'effect'

import type {Figure} from '#game/figure.ts'
import type {Game} from '#game/game.ts'
import type {Variant} from '#game/variant.ts'
import type {Giant} from '#giants/giant.ts'
import type {Place} from '#room/contract.ts'

// What the computer does for a rule, twenty times a second: whether this person `needs` riders of its now, how those `help`, and whether its thumb `holds`.
export type Computer = {
	readonly help: (person: Figure, riders: readonly Figure[]) => void
	readonly holds: (figure: Figure) => boolean
	readonly needs: (person: Figure) => boolean
}

// Something riders do to each other, in one game. Rules only, no drawing. Another one extends this and overrides only what it needs.
export class Rule {
	protected readonly game: Game

	constructor(game: Game) {
		this.game = game
	}

	readonly computer: Option.Option<Computer> = Option.none()

	// Every frame, for the person this machine plays. What it does to another rider everybody hears through `game.tell`.
	readonly step: (figure: Figure, dt: number) => void = Function.constVoid

	// Somebody told this rider something: `values` are what they sent. Every other machine hears it, the server too, so the rider answers the same way everywhere. A rule may remember only what is over in a moment, like a ring in the air: what lasts belongs to the rider, for whoever comes later.
	readonly hear: (figure: Figure, from: Place, values: readonly number[]) => void = Function.constVoid

	// Whether this friend throws somebody off their hands to where this rule wants them, instead of just up.
	readonly throws: (figure: Figure, friend: Figure) => boolean = Function.constFalse

	// Before each step of each rider, on every machine: what pulls at them. So a friend rides here as on their own phone, also while there is no news of them.
	readonly pull: (figure: Figure, dt: number) => void = Function.constVoid

	// After everybody moved, on every machine: who is tied to whom.
	readonly tie: (dt: number) => void = Function.constVoid

	// Somebody broke a giant, on every machine.
	readonly broke: (giant: Giant, by: Figure) => void = Function.constVoid
}

// `rule` starts it anew for a game, so what it has to remember it keeps to itself.
export type RuleKind = Variant & {readonly rule: (game: Game) => Rule}
