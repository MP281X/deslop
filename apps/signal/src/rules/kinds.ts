// Every kind of body there is. One enemy, or one boss, is one entry here and one in the page's roster: what it is made of,
// how it moves and strikes, what it can take and how it thinks. Nothing else asks for a kind by its name.
import {Array, Hash, Record, Schema, Struct, pipe} from 'effect'

import {CAGED, DOORMAN, FOE, HALF, HERO, SENTINEL, STALKER, TORN} from './builds.ts'
import {CagedMind} from './caged-mind.ts'
import {FoeMind} from './foe-mind.ts'
import type {Curve} from './gait.ts'
import {GateMind} from './gate-mind.ts'
import {HalfMind} from './half-mind.ts'
import {handlingOf} from './handling.ts'
import {KeeperMind} from './keeper-mind.ts'
import type {BodyTraits, EnemyTraits, Role} from './kind.ts'
import {MOOD} from './mind.ts'
import {NOTHING} from './motion.ts'
import type {Motion} from './motion.ts'
import {CAGED_CARRY, CAGED_MOTIONS, CAGED_SPENT} from './motions-caged.ts'
import {DOORMAN_CARRY, DOORMAN_MOTIONS, DOORMAN_SPENT} from './motions-doorman.ts'
import {HALF_CARRY, HALF_MOTIONS, HALF_SPENT} from './motions-half.ts'
import {SENTINEL_MOVES, STALKER_MOVES} from './motions-keepers.ts'
import {TORN_CARRY, TORN_MOTIONS, TORN_SPENT} from './motions-torn.ts'
import {FOE_CARRY, FOE_MOTIONS, HERO_CARRY, HERO_MOTIONS, SPENT} from './motions.ts'
import type {Tape} from './tape.ts'
import {TornMind} from './torn-mind.ts'

// An enemy gives way more than the hero to a light blow, and is pushed a little less far. It leans in by less as it walks.
const FOE_GIVES = {
	hitJolt: {gives: 1.35},
	hitPose: {hurt: 1.4},
	hitPush: {gives: 0.92},
	lean: {runs: [1, 5, 9, 13, 17, 30, 34] satisfies Curve},
	turn: {swings: 0}
}
const WALKER = {glides: false, runs: false, stout: false}
// One of many: another takes its place as soon as somebody new comes.
const GUARD = {away: 0, leash: 12, role: 'guard'} as const
// There is only ever one of it, and it stays away a while once it is beaten.
const BOSS = {...GUARD, away: 180, role: 'boss'} as const

function enemy<Name extends string, Move extends string>(name: Name, traits: EnemyTraits<Move>) {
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
		handling: handlingOf(FOE_GIVES),
		life: 1,
		mind: (me, table, dice) =>
			new FoeMind(me, table, dice, {
				again: 0.35,
				blows: {high: 'slam', quick: 'sweep', wide: 'reap'},
				comes: {eager: 20, heat: 0.3, often: 1.5, range: [3.1, 4.7]},
				fedUp: {hops: 0.3, quick: 0.8, waits: [0.15, 0.3], wide: 0.9},
				getsUp: {off: 0.45, range: 3.4, waits: [0.1, 0.2]},
				heat: {crowd: 0.9, far: 0.44, near: 0.6, strikes: [0.55, 6]},
				known: 2.1,
				loading: {after: 0.7, aside: [1.5, 1.3], breaks: 0.3, dodges: 0.75, notes: 0.45},
				near: 2.5,
				pace: 3.1,
				pairs: true,
				picks: {from: 2.2, high: 0.45, wide: 0.25},
				replies: {often: 0.4, quick: 0.55, range: 3.4, wasted: {often: 0.75, range: 4.2}, wide: 0.6},
				shies: {chance: 0.3, range: 2.7, weak: 0.3},
				shifts: {aside: [1.3, 1.2], often: 0.4, waits: [0.2, 0.4]},
				starts: {mood: MOOD.come, wait: 0.4},
				swings: [0.86, 0.3],
				walks: {turns: 0.3, waits: [0.5, 1.3]}
			}),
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
		handling: handlingOf({...FOE_GIVES, move: {tired: 7}}),
		life: 1.3,
		mind: (me, table, dice) =>
			new CagedMind(me, table, dice, {
				again: 0.3,
				answers: {chance: 0.3, circle: 3.2, run: [2.9, 6.5]},
				backs: {waits: [0.5, 0.5], wide: 1.8},
				fedUp: {chance: 0.5, steel: 0.6, waits: [0.6, 0.5], wide: 1.6},
				heat: {comes: 0.9, lasts: 3.4, near: 2.6, range: 2.6, strikes: [0.3, 3]},
				level: 2.2,
				looks: {chance: 0.85, range: [3.3, 6.2], waits: [0.33, 0.5]},
				pace: 4.7,
				pairs: false,
				release: {aside: [1.5, 1.3], chance: 0.7, range: 4},
				ring: {again: [0.4, 0.7], at: 4.9, turns: 0.45, waits: [0.7, 0.6]},
				run: {beside: 1.15, chosen: 0.82, fastest: 9.5, from: 2.9, trails: 0.955},
				seizes: 0.5,
				shies: {chance: 0.35, range: 2.7, weak: 0},
				starts: {mood: MOOD.ring, wait: 0.8},
				swings: [0.94, 0.16]
			}),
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
		handling: handlingOf(FOE_GIVES),
		life: 1.4,
		mind: (me, table, dice) =>
			new HalfMind(me, table, dice, {
				again: {chance: 0.35, claw: 0.8, far: 3.4, reach: [2, 4]},
				fedUp: {range: 3.6, steel: 0.7},
				getsUp: {range: 3.6, steel: 0.5},
				gropes: {from: 0.6, pace: 0.9, range: 1.9, turns: 1.2},
				heat: {crowd: 1.15, far: 0.2, mid: 1.1, near: 1.3, strikes: [0.5, 0.99]},
				level: 1.6,
				loading: {after: [0.05, 0.4], chance: 0.8, range: 3.8},
				pace: 2.6,
				pairs: false,
				picks: {claw: 3.1, far: 0.5, near: 0.7, reach: 3.8},
				seizes: {chance: 0.5, range: 3.9},
				stamp: 1.3,
				starts: {mood: MOOD.come, wait: 0.4},
				third: {chance: 0.6, steel: 0.8},
				turns: 1.7,
				walk: {far: 5, pace: 1.35, second: 1.85, stops: 1.75}
			}),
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
		handling: handlingOf({...FOE_GIVES, move: {against: 34, tired: 34}}),
		life: 1.4,
		mind: (me, table, dice) =>
			new TornMind(me, table, dice, {
				again: {chance: 0.38, range: 5},
				drifts: 6.4,
				fedUp: {chance: 0.5, steel: 0.3},
				heat: {far: 0.8, kin: 0.75, near: 1.6, others: 2.2, strikes: [0.5, 1.33]},
				level: 1.6,
				line: {crowd: 0.85, opens: 1.8, waits: [0.4, 0.6]},
				lingers: 0.6,
				loading: {after: [0.1, 0.5], chance: 0.92, range: 5, strikes: 0.6},
				opens: [0.7, 0.9],
				outer: 3.7,
				pace: 3.6,
				pairs: false,
				release: {chance: 0.85, range: 4},
				seizes: 5,
				sheet: {alone: 0.42, crowd: 0.25, from: 1.7},
				shies: {chance: 0.35, range: 2.7, weak: 0},
				slides: [0.34, 0.34],
				starts: {mood: MOOD.still, wait: 0.5},
				strikes: 6.4,
				third: {chance: 0.75, steel: 0.3}
			}),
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
		handling: handlingOf(FOE_GIVES),
		life: 3.97,
		mind: (me, table, dice) =>
			new GateMind(me, table, dice, {
				across: {after: 0.6, arrives: {from: 0.615, least: 0.82, metre: 0.102, most: 1.22}, blow: 'slide'},
				close: ['jab', 'shove'],
				faces: 0.32,
				pace: 2.4,
				pairs: false,
				phrases: [
					{below: 1, blows: ['slam', 'mow', 'shove', 'late', 'slide', 'drop', 'shove', 'slam', 'mow', 'late']},
					{
						below: 0.5,
						blows: ['jab', 'arm', 'crush', 'wheel', 'slide', 'drop', 'jab', 'arm', 'crush', 'wheel', 'arm', 'jab']
					}
				],
				reach: {blows: {jab: 3.6, shove: 2.65, slide: 5.8}, usual: 3.27},
				starts: {mood: MOOD.come, wait: 0.82},
				taller: 1.6,
				waits: {blow: [0.18, 0.26], phrase: 1.4}
			}),
		motions: DOORMAN_MOTIONS,
		spent: DOORMAN_SPENT,
		weight: 900
	}),
	enemy('sentinel', {
		...WALKER,
		...BOSS,
		...SENTINEL_MOVES,
		balance: 2.5,
		build: SENTINEL,
		handling: handlingOf({...FOE_GIVES, hitPush: {gives: 0.07}}),
		life: 3.9,
		mind: (me, table, dice) =>
			new KeeperMind(me, table, dice, {
				first: ['rivet', 'sluice', 'weight', 'rivet', 'weight'],
				hunt: 0,
				pace: 2.4,
				pairs: false,
				reach: {breakwater: 7, rip: 4.2, rivet: 3.2, sluice: 4.5, weight: 3.8},
				second: ['breakwater', 'rip', 'rivet', 'sluice', 'weight', 'rip'],
				starts: {mood: MOOD.come, wait: 0.75},
				waits: 0.29
			}),
		stout: true,
		weight: 1300
	}),
	enemy('stalker', {
		...WALKER,
		...BOSS,
		...STALKER_MOVES,
		balance: 2,
		build: STALKER,
		handling: handlingOf({...FOE_GIVES, hitPush: {gives: 0.2}}),
		life: 3.5,
		mind: (me, table, dice) =>
			new KeeperMind(me, table, dice, {
				first: ['bound', 'nail', 'broadside', 'bound', 'broadside'],
				hunt: 3.4,
				pace: 6.4,
				pairs: false,
				reach: {bound: 4, broadside: 3.5, close: 6.6, crossing: 7.5, nail: 2.3},
				second: ['crossing', 'close', 'bound', 'broadside', 'crossing', 'nail'],
				starts: {mood: MOOD.ring, wait: 0.9},
				waits: 0.44
			}),
		runs: true,
		weight: 260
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
	handling: handlingOf({stagger: {balance: 100, recovers: 14}}),
	motions: HERO_MOTIONS,
	name: 'hero',
	role: 'hero',
	spent: SPENT,
	weight: 90
} as const satisfies Kind

const KINDS = [HERO_KIND, ...ENEMY_KINDS] as const
// Every move of one of them.
export type MoveOf<Name extends KindName> = string &
	keyof Extract<Array.ReadonlyArray.Infer<typeof KINDS>, {readonly name: Name}>['motions']

export function enemyAt(number: number) {
	return ENEMY_KINDS[number] ?? ENEMY_KINDS[0]
}

export function numberOfEnemy(name: typeof EnemyName.Type) {
	return Array.takeWhile(ENEMY_KINDS, kind => kind.name !== name).length
}

// Moves go by their number between server and phone, and in a kept game. Some names stand for several moves.
export const NAMES = Array.dedupe([
	'',
	...Array.flatMap(KINDS, kind => Struct.keys(kind.motions)),
	'stagger',
	'body',
	'jump'
])
// Who there is and what each can do, in the order of their numbers.
export const CONTENT = pipe(
	KINDS,
	Array.flatMap(kind => [kind.name, ...Struct.keys(kind.motions)]),
	Array.join(' '),
	Hash.string
)
const NUMBERS: Readonly<Record<string, number>> = Record.fromEntries(Array.map(NAMES, (name, number) => [name, number]))

export function moveOf(name: string) {
	return NUMBERS[name] ?? 0
}

// What a kind does in a move, by its number.
export function motionOf(kind: Kind, move: number): Motion {
	return kind.motions[NAMES[move] ?? ''] ?? NOTHING
}

export function wordOf(tape: Tape, word: string) {
	return NAMES[tape.num(moveOf(word))] ?? ''
}
