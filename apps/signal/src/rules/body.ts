// One hero as everything outside the rules sees them: the machine that plays them fills it in, and a friend's is read from what the friend's machine sent.
import type {Option} from 'effect'
import {Schema} from 'effect'

import type {Vec3} from './math.ts'

// On the way: idle to rise. In a fight: ready to hurt, and heavy, dodge, charge, ko and rise again.
export type ActKind = typeof ActKind.Type
export const ActKind = Schema.Literals([
	'idle',
	'run',
	'jump',
	'glide',
	'cut',
	'heavy',
	'charge',
	'dodge',
	'lost',
	'ko',
	'rise',
	'ready',
	'light',
	'deflect',
	'hurt'
])

export type ActPhase = typeof ActPhase.Type
export const ActPhase = Schema.Literals(['none', 'windup', 'active', 'recover', 'whiff', 'stun', 'crush'])

export type Act = {
	readonly isBlocked: boolean
	readonly isFast: boolean
	// A heavy blow the thumb had already loaded, or one that answers an opening: both come sooner.
	readonly isHeld: boolean
	// The thumb is still loading a heavy blow.
	readonly isHolding: boolean
	readonly kind: ActKind
	readonly left: number
	readonly phase: ActPhase
	readonly recover: number
	// Seconds since it began, how long it lasts and what is left of it.
	readonly since: number
	// Counts every swing, so two cuts in a row are told apart.
	readonly swing: number
	readonly total: number
	// How long this parry turns a blade, and how long the arms need afterwards.
	readonly window: number
	// Where a dodge goes, in the world.
	readonly x: number
	readonly z: number
}

export const RESTING: Act = {
	isBlocked: false,
	isFast: false,
	isHeld: false,
	isHolding: false,
	kind: 'idle',
	left: 0,
	phase: 'none',
	recover: 0,
	since: 0,
	swing: 0,
	total: 0,
	window: 0,
	x: 0,
	z: 0
}

// What happened to the body between two steps: ink that vanished, came back, or skin that met hot metal.
export type Passage = typeof Passage.Type
export const Passage = Schema.Literals(['back', 'burn', 'lost'])

export type Body = {
	readonly act: Act
	readonly aim: number
	// Seconds in the air, how high over the floor, and the height of that floor.
	readonly air: number
	readonly airHeight: number
	// Seconds past the edge of a road, falling.
	readonly beyond: number
	// Seconds of its own time.
	readonly clock: number
	// The kind of slab the feet stand on; nothing while falling.
	readonly deck: Option.Option<string>
	readonly dx: number
	readonly dy: number
	readonly dz: number
	readonly floor: number
	readonly hp: number
	readonly isFighting: boolean
	readonly isJumped: boolean
	readonly pace: number
	readonly parries: number
	readonly passage: Option.Option<Passage>
	// Seconds the blow that just landed still holds the body still.
	readonly stop: number
	readonly tilt: number
	readonly x: number
	readonly y: number
	// Where the body faces, and where its eyes and camera look. Forward is (sin yaw, cos yaw); the camera looks along (-sin aim, -cos aim).
	readonly yaw: number
	readonly z: number
}

export const LIFE = 100

export type FoeKind = typeof FoeKind.Type
export const FoeKind = Schema.Literals(['reaper', 'doorman'])

export type Blow = typeof Blow.Type
export const Blow = Schema.Literals(['arm', 'crush', 'drop', 'hook', 'jab', 'late', 'shove', 'slam', 'slide', 'sweep'])

export type AttackKey = typeof AttackKey.Type
export const AttackKey = Schema.Literals(['hookSweep', 'overhead', 'redLunge', ...Blow.literals])

export type Sign = typeof Sign.Type
export const Sign = Schema.Literals(['red', 'white'])

export type FoeAction = typeof FoeAction.Type
export const FoeAction = Schema.Literals(['deflect', 'fall', 'idle', 'stagger', 'strike', 'warn'])

// The enemy as it is drawn.
export type FoeView = {
	readonly action: FoeAction
	readonly at: Vec3
	readonly attack: AttackKey
	// Seconds since it fell, 0 while it stands.
	readonly fallen: number
	readonly floor: readonly number[]
	readonly hp: number
	readonly isGuarding: boolean
	readonly kind: FoeKind
	readonly most: number
	// From 0 to 1 through the action; nothing while it only stands or walks, which goes by its own clock.
	readonly progress: Option.Option<number>
	readonly second: number
	// A warning is showing: white can be parried, red has to be dodged.
	readonly sign: Option.Option<Sign>
	// Seconds of the hit-stop that are left.
	readonly stop: number
	readonly yaw: number
}

// What the rules have to say to the eyes and ears. Every point is where it happened, in the world, and (dx, dz) the way of the blow.
const At = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])
const Impact = {at: At, by: Schema.Int, dx: Schema.Finite, dz: Schema.Finite}

export type Happening = typeof Happening.Type
export const Happening = Schema.TaggedUnion({
	Blocked: Impact,
	Died: Impact,
	Dodged: Impact,
	Evaded: Impact,
	Felled: {...Impact, isHeavy: Schema.Boolean},
	Hurt: {...Impact, isCrushed: Schema.Boolean},
	Landed: {...Impact, damage: Schema.Finite, isHeavy: Schema.Boolean},
	Missed: {at: At, by: Schema.Int},
	Parried: Impact,
	// The edge arrives so many seconds from now.
	Swung: {arrives: Schema.Finite, at: At, by: Schema.Int, isHeavy: Schema.Boolean}
})
