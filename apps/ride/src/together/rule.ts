import type {Option} from 'effect'

import type {Figure} from '#game/figure.ts'
import type {Game} from '#game/game.ts'
import type {Variant} from '#game/variant.ts'
import type {Place} from '#room/contract.ts'

// What the computer does for a rule, twenty times a second: whether this person `needs` riders of its now, how those `help`, and whether its thumb `holds`.
export type Computer = {
	readonly help: (person: Figure, riders: readonly Figure[]) => void
	readonly holds: (figure: Figure) => boolean
	readonly needs: (person: Figure) => boolean
}

// Something riders do to each other, in one game. Rules only, no drawing.
export type Rule = {
	readonly computer: Option.Option<Computer>
	// Somebody told this rider something: `values` are what they sent. Every other machine hears it, the server too, so the rider answers the same way everywhere. Only the rider may remember it: a memory of the rule would differ between machines.
	readonly hear: (figure: Figure, from: Place, values: readonly number[]) => void
	// Every frame, for the person this machine plays. What it does to another rider everybody hears through `game.tell`.
	readonly step: (figure: Figure, dt: number) => void
}

// `rule` starts it anew for a game, so what it has to remember it keeps to itself.
export type RuleKind = Variant & {readonly rule: (game: Game) => Rule}
