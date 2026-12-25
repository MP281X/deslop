import {Effect, Number, Random, Schema, Struct, pipe} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'

import {RpcMember} from '@deslop/runtime/shared/auth'

import {BlowKind, FighterState, MoveKind, TileState, WeaponId} from './shared.ts'

// A game holds one to eight fighters. People take the places from the first one on, and computer friends fill at least two places when empty.
export type Place = typeof Place.Type
export const Place = Schema.Literals([0, 1, 2, 3, 4, 5, 6, 7])
export const PLACES = Place.literals

// Minimum active fighters in the arena: 1 player + 2 computer friends.
export const BASE_FIGHTERS = 3

// The name a variant has in its axis' list.
export type VariantId = typeof VariantId.Type
export const VariantId = pipe(
	Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,23}$/u)),
	Schema.brand('RideVariantId')
)

export const SLIDERS = {
	camera: {high: 1.5, low: 0.75, name: 'Camera', start: 1, step: 0.05},
	friends: {high: 7, low: 2, name: 'Friends', start: 2, step: 1},
	scale: {high: 2, low: 0.5, name: 'Scale', start: 2, step: 0.25}
} as const
export const Slider = Schema.Literals(['camera', 'friends', 'scale'])

export type One = typeof One.Type
export const One = Schema.Literals(['boss', 'place', 'look'])

export class Choice extends Schema.Class<Choice, {readonly brand: unique symbol}>('ride/Choice')({
	one: Schema.Struct({boss: VariantId, look: VariantId, place: VariantId}),
	sliders: Schema.Struct({
		camera: Schema.Finite.check(Schema.isBetween({maximum: SLIDERS.camera.high, minimum: SLIDERS.camera.low})),
		friends: Schema.Finite.check(Schema.isBetween({maximum: SLIDERS.friends.high, minimum: SLIDERS.friends.low})),
		scale: Schema.Finite.check(Schema.isBetween({maximum: SLIDERS.scale.high, minimum: SLIDERS.scale.low}))
	})
}) {}

export const TODAY = Choice.make({
	one: {boss: VariantId.make('doorman'), look: VariantId.make('ink-paint'), place: VariantId.make('tower')},
	sliders: {camera: SLIDERS.camera.start, friends: SLIDERS.friends.start, scale: SLIDERS.scale.start}
})

export type Change = typeof Change.Type
export const Change = Schema.TaggedUnion({
	Picked: {axis: One, variant: VariantId},
	Reset: {},
	Restart: {},
	Slid: {slider: Slider, value: Schema.Finite}
})

export function changed(choice: Choice, change: Change): Choice {
	return Change.match(change, {
		Picked: picked => Choice.make(Struct.assign(choice, {one: {...choice.one, [picked.axis]: picked.variant}})),
		Reset: () => TODAY,
		Restart: () => choice,
		Slid: slid => {
			const range = SLIDERS[slid.slider]
			const value = Number.clamp(slid.value, {maximum: range.high, minimum: range.low})
			return Choice.make(Struct.assign(choice, {sliders: {...choice.sliders, [slid.slider]: value}}))
		}
	})
}

// What a chain remembers and a blade touches.
const Name = Schema.String.check(Schema.isMaxLength(24))
const Vec3Schema = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])
const BossStateSchema = Schema.Literals(['wait', 'idle', 'blow', 'stuck', 'spent', 'reel', 'turn', 'dead'])
const TrickKindSchema = Schema.Literals(['late', 'quick', 'side'])

export class RopeMark extends Schema.Class<RopeMark, {readonly brand: unique symbol}>('ride/RopeMark')({
	boss: Schema.Boolean,
	miss: Schema.Boolean,
	x: Schema.Finite,
	y: Schema.Finite,
	z: Schema.Finite
}) {}

export class FighterMark extends Schema.Class<FighterMark, {readonly brand: unique symbol}>('ride/FighterMark')({
	airDodge: Schema.Boolean,
	bruise: Schema.Finite,
	dx: Schema.Finite,
	dz: Schema.Finite,
	falls: Schema.Int,
	hop: Schema.Finite,
	inChain: Schema.Boolean,
	inv: Schema.Finite,
	k: Schema.OptionFromOptionalKey(MoveKind),
	mx: Schema.Finite,
	mz: Schema.Finite,
	n: Schema.Int,
	pieces: Schema.Int,
	place: Place,
	rope: Schema.OptionFromOptionalKey(RopeMark),
	s: FighterState,
	skills: Schema.Tuple([Schema.OptionFromOptionalKey(Schema.String), Schema.OptionFromOptionalKey(Schema.String)]),
	sprint: Schema.Boolean,
	t: Schema.Finite,
	vx: Schema.Finite,
	vy: Schema.Finite,
	vz: Schema.Finite,
	weapon: WeaponId,
	x: Schema.Finite,
	y: Schema.Finite,
	yaw: Schema.Finite,
	z: Schema.Finite
}) {}

// How somebody plays, which only their own machine knows and his rules ask for.
export class HandMark extends Schema.Class<HandMark, {readonly brand: unique symbol}>('ride/HandMark')({
	calm: Schema.Finite,
	clear: Schema.Finite,
	force: Schema.Finite,
	pace: Schema.Finite,
	thumb: Schema.Boolean,
	tired: Schema.Boolean
}) {}

export class BossMark extends Schema.Class<BossMark, {readonly brand: unique symbol}>('ride/BossMark')({
	anger: Schema.Int,
	base: Schema.Finite,
	blowDur: Schema.Finite,
	blowId: Schema.Int,
	blowTell: Schema.Finite,
	dmg: Schema.Finite,
	face: Schema.Int,
	fl: Schema.Finite,
	flPart: Schema.String,
	flinch: Schema.Finite,
	guard: Schema.Finite,
	how: Schema.String,
	i: Schema.Int,
	k: Schema.OptionFromOptionalKey(BlowKind),
	kx: Schema.Finite,
	kz: Schema.Finite,
	left: Schema.Int,
	lesson: Schema.Int,
	open: Schema.Finite,
	openT: Schema.Finite,
	s: BossStateSchema,
	spare: Schema.Finite,
	t: Schema.Finite,
	tgt: Schema.OptionFromOptionalKey(Place),
	trickKind: Schema.OptionFromOptionalKey(TrickKindSchema),
	trickSide: Schema.Finite,
	vx: Schema.Finite,
	vy: Schema.Finite,
	vz: Schema.Finite,
	x: Schema.Finite,
	y: Schema.Finite,
	yaw: Schema.Finite,
	z: Schema.Finite
}) {}

export class TileMark extends Schema.Class<TileMark, {readonly brand: unique symbol}>('ride/TileMark')({
	gx: Schema.Finite,
	gz: Schema.Finite,
	id: Schema.Int,
	moving: Schema.Finite,
	state: TileState,
	toGx: Schema.Finite,
	toGz: Schema.Finite,
	toY: Schema.Finite,
	top: Schema.Finite,
	y: Schema.Finite
}) {}

export class StubMark extends Schema.Class<StubMark, {readonly brand: unique symbol}>('ride/StubMark')({
	i: Schema.Int,
	tall: Schema.Finite
}) {}

export class ItemMark extends Schema.Class<ItemMark, {readonly brand: unique symbol}>('ride/ItemMark')({
	id: Schema.Int,
	k: Schema.OptionFromOptionalKey(WeaponId),
	skill: Schema.OptionFromOptionalKey(Schema.String),
	x: Schema.Finite,
	z: Schema.Finite
}) {}

export class ChainMark extends Schema.Class<ChainMark, {readonly brand: unique symbol}>('ride/ChainMark')({
	cuts: Schema.Int,
	has: Schema.Array(Schema.String.check(Schema.isMaxLength(32))).check(Schema.isMaxLength(64)),
	hold: Schema.Finite,
	n: Schema.Int,
	t: Schema.Finite,
	who: Schema.OptionFromOptionalKey(Place)
}) {}

export class BallMark extends Schema.Class<BallMark, {readonly brand: unique symbol}>('ride/BallMark')({
	a: Vec3Schema,
	at: Vec3Schema,
	dur: Schema.Finite,
	from: Place,
	n: Schema.Int,
	t: Schema.Finite,
	to: Schema.OptionFromOptionalKey(Place)
}) {}

export class FoeMark extends Schema.Class<FoeMark, {readonly brand: unique symbol}>('ride/FoeMark')({
	backWait: Schema.Finite,
	id: Schema.Int,
	pieces: Schema.Int,
	s: FighterState,
	t: Schema.Finite,
	vx: Schema.Finite,
	vy: Schema.Finite,
	vz: Schema.Finite,
	wind: Schema.Finite,
	x: Schema.Finite,
	y: Schema.Finite,
	yaw: Schema.Finite,
	z: Schema.Finite
}) {}

// What somebody does that counts for all, with client timestamp for server lookback.
export type Deed = typeof Deed.Type
export const Deed = Schema.TaggedUnion({
	Answer: {
		at: Vec3Schema,
		blowId: Schema.Int,
		kind: Schema.Literals(['dodge', 'hurt', 'over', 'parry', 'rope', 'spring']),
		stickX: Schema.Finite,
		stickZ: Schema.Finite,
		time: Schema.Finite
	},
	Bounce: {at: Vec3Schema, k: Name, time: Schema.Finite},
	Cash: {time: Schema.Finite},
	Changed: {change: Change},
	Cut: {
		at: Vec3Schema,
		dir: Vec3Schema,
		isAir: Schema.Boolean,
		k: MoveKind,
		moveN: Schema.Int,
		part: Name,
		target: Schema.Literals(['boss', 'down', 'foe', 'friend']),
		targetId: Schema.Int,
		time: Schema.Finite,
		weight: Schema.Finite
	},
	Pass: {at: Vec3Schema, stickX: Schema.Finite, stickZ: Schema.Finite, time: Schema.Finite},
	Pull: {target: Place},
	Take: {stickX: Schema.Finite, stickZ: Schema.Finite, want: Schema.Finite}
})

// Ordered authoritative announcements from the server.
export type News = typeof News.Type
export const News = Schema.TaggedUnion({
	BossEvent: {event: Schema.String, how: Schema.String, place: Schema.OptionFromOptionalKey(Place)},
	Cash: {at: Vec3Schema, n: Schema.Int, place: Place, sum: Schema.Int},
	Changed: {at: Schema.Finite, change: Change},
	Clang: {at: Vec3Schema, dir: Vec3Schema, part: Schema.String, place: Place},
	Ground: {id: Schema.Int, state: TileState},
	Hit: {
		at: Vec3Schema,
		back: Schema.Boolean,
		dir: Vec3Schema,
		isAir: Schema.Boolean,
		n: Schema.Int,
		part: Schema.String,
		place: Place,
		target: Schema.Literals(['boss', 'foe']),
		targetId: Schema.Int,
		weight: Schema.Finite
	},
	Hurt: {
		at: Vec3Schema,
		down: Schema.Boolean,
		fromX: Schema.Finite,
		fromZ: Schema.Finite,
		k: Schema.Finite,
		nudge: Schema.Boolean,
		place: Place
	},
	Parry: {at: Vec3Schema, n: Schema.Int, place: Place, to: Schema.OptionFromOptionalKey(Place)},
	Pull: {by: Place, target: Place},
	Raised: {place: Place, returned: Schema.Boolean},
	Restart: {seed: Schema.Int},
	StubBroke: {i: Schema.Int},
	Take: {place: Place, weapon: WeaponId}
})
export type ChangedNews = typeof News.cases.Changed.Type

const Digits = Schema.String.check(Schema.isPattern(/^\d{1,20}$/u))
export const Run = Digits.pipe(Schema.brand('RideRun'))
export const Key = Digits.pipe(Schema.brand('RideKey'))
export const digits = Effect.map(Random.nextIntBetween(1, 1e15), n => `${n}`)

const WorldSnapshotFields = {
	ball: Schema.OptionFromOptionalKey(BallMark),
	boss: BossMark,
	chain: ChainMark,
	foes: Schema.Array(FoeMark).check(Schema.isMaxLength(8)),
	heard: Schema.Int,
	items: Schema.Array(ItemMark).check(Schema.isMaxLength(24)),
	lost: Schema.Boolean,
	seconds: Schema.Finite,
	stubs: Schema.Array(StubMark).check(Schema.isMaxLength(16)),
	tiles: Schema.Array(TileMark).check(Schema.isMaxLength(36)),
	won: Schema.Boolean
}

// Complete fight snapshot: carried in Welcome and Join so late joiners and server restarts resume cleanly.
export class FightState extends Schema.Class<FightState, {readonly brand: unique symbol}>('ride/FightState')({
	...WorldSnapshotFields,
	choice: Choice,
	coming: Schema.Array(News.cases.Changed).check(Schema.isMaxLength(64)),
	run: Run,
	seed: Schema.Int
}) {}

export class Join extends Schema.Class<Join, {readonly brand: unique symbol}>('ride/Join')({
	count: Schema.Int,
	fight: FightState,
	isLive: Schema.Boolean,
	keys: Schema.NonEmptyArray(Key).check(Schema.isMaxLength(4)),
	mark: FighterMark,
	place: Place,
	today: Schema.tag('doorman')
}) {}

export class Welcome extends Schema.Class<Welcome, {readonly brand: unique symbol}>('ride/Welcome')({
	fight: FightState,
	fighters: Schema.Array(FighterMark).check(Schema.isMaxLength(PLACES.length)),
	people: Schema.Array(Place).check(Schema.isMaxLength(PLACES.length)),
	place: Place
}) {}

export const UNTOLD = 32

export class Move extends Schema.Class<Move, {readonly brand: unique symbol}>('ride/Move')({
	deeds: Schema.Array(Schema.Struct({count: Schema.Int, deed: Deed})).check(Schema.isMaxLength(UNTOLD)),
	hand: HandMark,
	heard: Schema.Int,
	mark: FighterMark,
	seconds: Schema.Finite
}) {}

export class Moved extends Schema.Class<Moved, {readonly brand: unique symbol}>('ride/Moved')({
	...WorldSnapshotFields,
	count: Schema.Int,
	fighters: Schema.Array(FighterMark).check(Schema.isMaxLength(PLACES.length)),
	news: Schema.Array(News),
	people: Schema.Array(Place).check(Schema.isMaxLength(PLACES.length)),
	waited: Schema.Finite
}) {}

export class Feeling extends Schema.Class<Feeling, {readonly brand: unique symbol}>('ride/Feeling')({
	fps: Schema.Finite,
	height: Schema.Finite,
	late: Schema.Finite,
	middle: Schema.Finite,
	opened: Schema.Finite,
	people: Schema.Finite,
	ratio: Schema.Finite,
	scale: Schema.Finite,
	script: Schema.Finite,
	slowest: Schema.Finite,
	width: Schema.Finite
}) {}

export class RideError extends Schema.TaggedError<RideError, {readonly brand: unique symbol}>()('RideError', {
	message: Schema.String
}) {}

export const RideRpcs = RpcGroup.make(
	Rpc.make('room.join', {payload: Join, stream: true, success: Welcome}).middleware(RpcMember),
	Rpc.make('room.move', {error: RideError, payload: Move, success: Moved}).middleware(RpcMember),
	Rpc.make('room.feel', {payload: {feeling: Feeling}}).middleware(RpcMember)
)
