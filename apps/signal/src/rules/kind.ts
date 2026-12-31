// What there is to say of a kind of body: what it is made of, how it moves, what it can take and how it thinks.
import {Schema} from 'effect'

import type {Build} from './builds.ts'
import type {Fighter} from './fighter.ts'
import type {Handling} from './handling.ts'
import type {Dice, Mind, Table, Ways} from './mind.ts'
import type {Keys, Motion, Pose} from './motion.ts'
import type {Learnt} from './motions.ts'

export type BodyTraits<Move extends string = string> = {
	// Its bones, how thick it is, and the weapon in its hands.
	readonly build: Build
	// How it stands and walks with it.
	readonly carry: Keys
	// It takes no steps.
	readonly glides: boolean
	// How it feels to move it. Its values may change while it lives.
	readonly handling: Handling
	readonly motions: Readonly<Record<Move, Motion>>
	// It runs by nature: it slides rather than turns round, and trails its weapon early.
	readonly runs: boolean
	// Hardly any balance left.
	readonly spent: Pose
	// It bears a blow sooner than others.
	readonly stout: boolean
	// Kilograms: on the hook an enemy lighter than he is comes to him, and to any other he goes himself.
	readonly weight: number
}

// A boss is met once: only one of it is there, no other takes its place, and it stays away once beaten.
export const Role = Schema.Literals(['hero', 'guard', 'boss'])

export type EnemyTraits<Move extends string = string> = BodyTraits<Move> & {
	// Seconds it stays away once it is beaten and nobody sees it lie there.
	readonly away: number
	// Its hidden balance and its life against the first enemy's.
	readonly balance: number
	// Metres beyond its ground to which it follows.
	readonly leash: number
	readonly life: number
	readonly mind: (me: Fighter, table: Table, dice: Dice) => Mind<Ways, NoInfer<Move>>
	// Beside its own moves, what every enemy can do.
	readonly motions: Readonly<Record<Move, Motion>> & Readonly<Record<typeof Learnt.Type, Motion>>
	readonly role: typeof Role.Type
}
