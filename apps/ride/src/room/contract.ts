import {Array, Number, Schema, Struct, pipe} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'

import {RpcMember} from '@deslop/runtime/shared/auth'

// A game is four riders. People take the places from the first one on, and the computer rides the empty ones.
export type Place = typeof Place.Type
export const Place = Schema.Literals([0, 1, 2, 3])
export const PLACES = Place.literals

// The name a variant has in its axis' list. The server only passes it on, so adding or removing a variant changes nothing here, and a phone that does not know one leaves it out.
export type VariantId = typeof VariantId.Type
export const VariantId = pipe(
	Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,23}$/u)),
	Schema.brand('RideVariantId')
)
const Variants = Schema.Array(VariantId).check(Schema.isMaxLength(24))
function today(...names: readonly string[]) {
	return Array.map(names, name => VariantId.make(name))
}

// What the dev menu slides, for everybody in the game.
export const SLIDERS = {
	camera: {high: 1.8, low: 0.6, name: 'Camera', start: 1, step: 0.05},
	dive: {high: 7, low: 1.5, name: 'Dive', start: 4, step: 0.1},
	gravity: {high: 56, low: 16, name: 'Gravity', start: 32, step: 1},
	lift: {high: 4, low: 0, name: 'Lift', start: 1, step: 0.1}
} as const
export const Slider = Schema.Literals(['gravity', 'dive', 'lift', 'camera'])

export type One = typeof One.Type
export const One = Schema.Literals(['steering', 'look'])
export type Several = typeof Several.Type
export const Several = Schema.Literals(['giants', 'land', 'together'])

// What a game plays with: one steering and one look, any giants, land and things to do together, a gift for each place, and the sliders. It lives as long as the game.
export class Choice extends Schema.Class<Choice, {readonly brand: unique symbol}>('ride/Choice')({
	gifts: Schema.Array(VariantId).check(Schema.isMaxLength(PLACES.length)),
	one: Schema.Struct({look: VariantId, steering: VariantId}),
	several: Schema.Struct({giants: Variants, land: Variants, together: Variants}),
	sliders: Schema.Struct({camera: Schema.Finite, dive: Schema.Finite, gravity: Schema.Finite, lift: Schema.Finite})
}) {}

// The place without a gift.
export const NO_GIFT = VariantId.make('none')
export const TODAY = Choice.make({
	gifts: today('glide', 'hit', 'throw', 'pull'),
	one: {look: VariantId.make('painted'), steering: VariantId.make('thumb')},
	several: {giants: today('antlers'), land: today('hills'), together: today('throw')},
	sliders: {
		camera: SLIDERS.camera.start,
		dive: SLIDERS.dive.start,
		gravity: SLIDERS.gravity.start,
		lift: SLIDERS.lift.start
	}
})

// One thing somebody touched in the menu, so two people changing two things both get their way.
export type Change = typeof Change.Type
export const Change = Schema.TaggedUnion({
	Gave: {gift: VariantId, place: Place},
	Picked: {axis: One, variant: VariantId},
	Reset: {},
	Slid: {slider: Slider, value: Schema.Finite},
	Turned: {axis: Several, isOn: Schema.Boolean, variant: VariantId}
})

// Giants and land keep at least one: without them there is nothing to ride on or for.
function turned(on: Choice['several'][Several], change: typeof Change.cases.Turned.Type) {
	const others = Array.filter(on, variant => variant !== change.variant)
	if (change.isOn) return Array.takeRight([...others, change.variant], 24)
	return Array.isReadonlyArrayEmpty(others) && change.axis !== 'together' ? on : others
}

export function changed(choice: Choice, change: Change) {
	return Change.match(change, {
		Gave: gave =>
			Choice.make(
				Struct.assign(choice, {
					gifts: Array.map(PLACES, (place, index) =>
						place === gave.place ? gave.gift : (choice.gifts[index] ?? NO_GIFT)
					)
				})
			),
		Picked: picked => Choice.make(Struct.assign(choice, {one: {...choice.one, [picked.axis]: picked.variant}})),
		Reset: () => TODAY,
		Slid: slid => {
			const range = SLIDERS[slid.slider]
			const value = Number.clamp(slid.value, {maximum: range.high, minimum: range.low})
			return Choice.make(Struct.assign(choice, {sliders: {...choice.sliders, [slid.slider]: value}}))
		},
		Turned: turn =>
			Choice.make(
				Struct.assign(choice, {several: {...choice.several, [turn.axis]: turned(choice.several[turn.axis], turn)}})
			)
	})
}

// How far a mark may say, in metres and metres a second: a day of riding, and no number that makes another phone work out the land up to there.
export const REACH = {across: 100, along: 1e7, speed: 1000, up: 10_000}
function within(reach: number) {
	return Schema.Finite.check(Schema.isBetween({maximum: reach, minimum: -reach}))
}

// Where a rider is and how it moves: along the way, across it and up, in metres and metres a second.
export class Mark extends Schema.Class<Mark, {readonly brand: unique symbol}>('ride/Mark')({
	air: Schema.Boolean,
	hold: Schema.Boolean,
	place: Place,
	s: within(REACH.along),
	speed: within(REACH.speed),
	thrown: Schema.Boolean,
	vs: within(REACH.speed),
	vx: within(REACH.speed),
	vy: within(REACH.speed),
	x: within(REACH.across),
	y: within(REACH.up)
}) {}

export const GiantNumber = Schema.Int.check(Schema.isBetween({maximum: 100_000, minimum: 0}))
// What a rule between riders says from one phone to another.
export class Word extends Schema.Class<Word, {readonly brand: unique symbol}>('ride/Word')({
	rule: VariantId,
	to: Place,
	values: Schema.Array(Schema.Finite).check(Schema.isMaxLength(8))
}) {}

// What a phone hears. The welcome is the first: its place, the friend to start beside, the giants already broken, the choice, and how many seconds the game has run.
export type News = typeof News.Type
export const News = Schema.TaggedUnion({
	Broke: {giant: GiantNumber, place: Place},
	// The choice, and the last change of this phone that is in it.
	Chosen: {choice: Choice, count: Schema.Int},
	// Who holds a place, and who moves the computer's riders.
	Crew: {owner: Place, places: Schema.Array(Place)},
	Moved: {marks: Schema.Array(Mark)},
	Said: {from: Place, word: Word},
	Welcome: {
		broke: Schema.Array(GiantNumber),
		choice: Choice,
		near: Schema.Option(Mark),
		place: Place,
		seconds: Schema.Finite
	}
})

// What a real phone felt in ten seconds.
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
	Rpc.make('room.join', {stream: true, success: News}).middleware(RpcMember),
	// The riders this phone moves: its own, and for the owner the computer's.
	Rpc.make('room.move', {
		error: RideError,
		payload: {marks: Schema.Array(Mark).check(Schema.isMaxLength(PLACES.length))}
	}).middleware(RpcMember),
	Rpc.make('room.shatter', {error: RideError, payload: {giant: GiantNumber}}).middleware(RpcMember),
	Rpc.make('room.say', {error: RideError, payload: {word: Word}}).middleware(RpcMember),
	Rpc.make('room.choose', {error: RideError, payload: {change: Change, count: Schema.Int}}).middleware(RpcMember),
	Rpc.make('room.feel', {error: RideError, payload: {feeling: Feeling}}).middleware(RpcMember)
)
