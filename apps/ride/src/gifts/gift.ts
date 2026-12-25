import {Function} from 'effect'

import {PLAIN} from '#game/figure.ts'
import type {Build, Figure} from '#game/figure.ts'
import type {Game} from '#game/game.ts'
import type {Knack} from '#game/rider.ts'
import type {Variant} from '#game/variant.ts'

// Before every step of every rider, the carrier included: what the gift does to that one. `rider.bend` changes what pulls at it in this step, `rider.nudge` moves it, `rider.toss` throws it up, `tie` puts it on a ribbon.
export type Touch = (figure: Figure, dt: number) => void

// What one rider is given. Rules only, no drawing.
export type Gift = Variant & {
	// How large it makes its carrier: a gift is seen before it does anything.
	readonly body: Build
	// What it does to the friends of its carrier. Every machine rides everybody by the same rules, so a friend's gift is felt here at once and without a message. What it has to remember it keeps to itself.
	readonly give: (carrier: Figure, game: Game) => Touch
	// What it changes about its carrier alone. The computer's thumb looks ahead with it too.
	readonly knack: Knack
}

// A rider without a gift, and what a gift leaves as it is.
export const NOTHING: Omit<Gift, keyof Variant> = {
	body: PLAIN,
	give: () => Function.constVoid,
	knack: Function.constVoid
}
