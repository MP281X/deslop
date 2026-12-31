// Every kind of body there is. One enemy, or one boss, is one entry here and one in the page's roster: what it is made of,
// how it moves and strikes, what it can take and how it thinks. Nothing else asks for a kind by its name.
import {Array, Record, Schema, Struct} from 'effect'

import {CagedMind} from './caged-mind.ts'
import {FoeMind} from './foe-mind.ts'
import {GateMind} from './gate-mind.ts'
import {HalfMind} from './half-mind.ts'
import type {BodyTraits, EnemyTraits, Role} from './kind.ts'
import {CAGED_CARRY, CAGED_MOTIONS, CAGED_SPENT} from './motions-caged.ts'
import {DOORMAN_CARRY, DOORMAN_MOTIONS, DOORMAN_SPENT} from './motions-doorman.ts'
import {HALF_CARRY, HALF_MOTIONS, HALF_SPENT} from './motions-half.ts'
import {TORN_CARRY, TORN_MOTIONS, TORN_SPENT} from './motions-torn.ts'
import {FOE_CARRY, FOE_MOTIONS, HERO_CARRY, HERO_MOTIONS, SPENT} from './motions.ts'
import {CAGED, DOORMAN, FOE, HALF, HERO, TORN} from './skeleton.ts'
import type {Tape} from './tape.ts'
import {TornMind} from './torn-mind.ts'

const WALKER = {glides: false, runs: false, stout: false}
// One of many: another takes its place as soon as somebody new comes.
const GUARD = {away: 0, leash: 12, role: 'guard', wakes: 2} as const
// There is only ever one of it, and it stays away a while once it is beaten.
const BOSS = {...GUARD, away: 180, role: 'boss'} as const

function enemy<Name extends string>(name: Name, traits: EnemyTraits) {
	return {...traits, foe: true, name} as const
}

// Every enemy, by the number it goes by between server and phone.
export const ENEMY_KINDS = [
	enemy('first', {
		...WALKER,
		...GUARD,
		balance: 1,
		build: FOE,
		carry: FOE_CARRY,
		life: 1,
		mind: (me, table, dice) => new FoeMind(me, table, dice),
		motions: FOE_MOTIONS,
		spent: SPENT,
		weight: 400
	}),
	enemy('caged', {
		...WALKER,
		...GUARD,
		balance: 1.3,
		build: CAGED,
		carry: CAGED_CARRY,
		life: 1.3,
		mind: (me, table, dice) => new CagedMind(me, table, dice),
		motions: CAGED_MOTIONS,
		runs: true,
		spent: CAGED_SPENT,
		weight: 60
	}),
	enemy('half', {
		...WALKER,
		...GUARD,
		balance: 1.3,
		build: HALF,
		carry: HALF_CARRY,
		life: 1.4,
		mind: (me, table, dice) => new HalfMind(me, table, dice),
		motions: HALF_MOTIONS,
		spent: HALF_SPENT,
		stout: true,
		weight: 300
	}),
	enemy('torn', {
		...WALKER,
		...GUARD,
		balance: 1.1,
		build: TORN,
		carry: TORN_CARRY,
		glides: true,
		life: 1.4,
		mind: (me, table, dice) => new TornMind(me, table, dice),
		motions: TORN_MOTIONS,
		spent: TORN_SPENT,
		weight: 25
	}),
	enemy('doorman', {
		...WALKER,
		...BOSS,
		balance: 1.625,
		build: DOORMAN,
		carry: DOORMAN_CARRY,
		life: 3.97,
		mind: (me, table, dice) => new GateMind(me, table, dice),
		motions: DOORMAN_MOTIONS,
		spent: DOORMAN_SPENT,
		weight: 900
	})
] as const

export const EnemyName = Schema.Literals(Array.map(ENEMY_KINDS, Struct.get('name')))
export type KindName = typeof KindName.Type
export const KindName = Schema.Literals(['hero', ...EnemyName.literals])

export type Kind =
	| (BodyTraits & {readonly foe: false; readonly name: 'hero'; readonly role: typeof Role.Type})
	| (EnemyTraits & {readonly foe: true; readonly name: typeof EnemyName.Type})

export const HERO_KIND = {
	...WALKER,
	build: HERO,
	carry: HERO_CARRY,
	foe: false,
	motions: HERO_MOTIONS,
	name: 'hero',
	role: 'hero',
	spent: SPENT,
	weight: 90
} as const satisfies Kind

export function enemyAt(number: number) {
	return ENEMY_KINDS[number] ?? ENEMY_KINDS[0]
}

export function numberOfEnemy(name: typeof EnemyName.Type) {
	return Array.takeWhile(ENEMY_KINDS, kind => kind.name !== name).length
}

// Moves go by their number between server and phone, and in a kept game. Some names stand for several moves.
export const NAMES = Array.dedupe([
	'',
	...Record.keys(HERO_MOTIONS),
	...Array.flatMap(ENEMY_KINDS, kind => Record.keys(kind.motions)),
	'stagger',
	'body',
	'jump'
])
const NUMBERS: Readonly<Record<string, number>> = Record.fromEntries(Array.map(NAMES, (name, number) => [name, number]))

export function moveOf(name: string) {
	return NUMBERS[name] ?? 0
}

// The colour a blow of this kind is announced in, by its number. Whatever else it does has none.
export function signOf(kind: Kind, move: number) {
	return kind.motions[NAMES[move] ?? '']?.warn ?? ''
}

export function wordOf(tape: Tape, word: string) {
	return NAMES[tape.num(moveOf(word))] ?? ''
}
