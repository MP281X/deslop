import {Array, Effect, Number, Random, Schema, Struct, pipe} from 'effect'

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
export const One = Schema.Literals(['steering', 'land', 'look'])
export type Several = typeof Several.Type
export const Several = Schema.Literals(['giants', 'together'])

// What a game plays with: one steering, one land and one look, any giants and things to do together, a gift for each place, and the sliders. It lives as long as the game.
export class Choice extends Schema.Class<Choice, {readonly brand: unique symbol}>('ride/Choice')({
	gifts: Schema.Array(VariantId).check(Schema.isMaxLength(PLACES.length)),
	one: Schema.Struct({land: VariantId, look: VariantId, steering: VariantId}),
	several: Schema.Struct({giants: Variants, together: Variants}),
	sliders: Schema.Struct({camera: Schema.Finite, dive: Schema.Finite, gravity: Schema.Finite, lift: Schema.Finite})
}) {}

// The place without a gift.
export const NO_GIFT = VariantId.make('none')
export const TODAY = Choice.make({
	gifts: today('glide', 'hit', 'throw', 'pull'),
	one: {land: VariantId.make('turns'), look: VariantId.make('painted'), steering: VariantId.make('brush')},
	several: {
		giants: today('antlers', 'stilts', 'tortoise', 'moth', 'serpent', 'totem'),
		together: today('tall', 'throw', 'tower', 'ring', 'hands', 'gust', 'bow', 'find', 'crown')
	},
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
	// Exactly these, in this order.
	Lined: {axis: Several, variants: Variants.check(Schema.isMinLength(1))},
	Picked: {axis: One, variant: VariantId},
	Reset: {},
	Slid: {slider: Slider, value: Schema.Finite},
	Turned: {axis: Several, isOn: Schema.Boolean, variant: VariantId}
})

// Giants keep at least one: without them there is nothing to ride for.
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
		Lined: lined => Choice.make(Struct.assign(choice, {several: {...choice.several, [lined.axis]: lined.variants}})),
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

// How far a mark may say, in metres and metres a second: longer than anybody rides, and near enough that a centimetre still counts.
export const REACH = {across: 100, along: 1e9, speed: 1000, up: 1e6}
function within(reach: number) {
	return Schema.Finite.check(Schema.isBetween({maximum: reach, minimum: -reach}))
}

// Where a rider is and how it moves: along the way, across it and up, in metres and metres a second. Enough to ride on from there by the same rules.
export class Mark extends Schema.Class<Mark, {readonly brand: unique symbol}>('ride/Mark')({
	aim: within(1),
	air: Schema.Boolean,
	hold: Schema.Boolean,
	// Seconds since the last bump, since a thumb last held, since the last throw, and since the thumb came down.
	hurt: Schema.Finite,
	idle: Schema.Finite,
	// On whose hands it stands.
	on: Schema.OptionFromOptionalKey(Place),
	rode: Schema.Finite,
	s: within(REACH.along),
	// 1, or less while a broken heart slows this rider's time down.
	slow: Schema.Finite.check(Schema.isBetween({maximum: 1, minimum: 0})),
	speed: within(REACH.speed),
	sure: Schema.Boolean,
	thrown: Schema.Finite,
	vs: within(REACH.speed),
	vx: within(REACH.speed),
	vy: within(REACH.speed),
	x: within(REACH.across),
	y: within(REACH.up)
}) {}
const Marks = Schema.Array(Mark)

// Sixteen numbers a giant: its heart, and the parts of it that come off.
export const GiantNumber = Schema.Int.check(Schema.isBetween({maximum: 1e8, minimum: 0}))
// What a rule between riders says about a rider, for everybody in the game.
export class Word extends Schema.Class<Word, {readonly brand: unique symbol}>('ride/Word')({
	rule: VariantId,
	to: Place,
	values: Schema.Array(Schema.Finite).check(Schema.isMaxLength(8))
}) {}

// Other land and giants begin so many metres ahead of the first rider.
export const AHEAD = 300

// What somebody does that counts for all, as their phone says it.
export type Deed = typeof Deed.Type
export const Deed = Schema.TaggedUnion({Broke: {giant: GiantNumber}, Changed: {change: Change}, Said: {word: Word}})

// The same as the server answers it: in one order for everybody, and a giant only for the first. A change begins at one moment, its land and giants at one place ahead of every rider.
export type News = typeof News.Type
export const News = Schema.TaggedUnion({
	Broke: {at: Schema.Finite, giant: GiantNumber, place: Place},
	Changed: {at: Schema.Finite, change: Change, from: within(REACH.along)},
	Said: {place: Place, word: Word}
})
export type Changed = typeof News.cases.Changed.Type

// From so many metres on, this land with these giants, the first of them with this number. The land may have begun sooner: where, how high up, and with which giant. With `hasTall` some of its giants are too tall for one.
export class Section extends Schema.Class<Section, {readonly brand: unique symbol}>('ride/Section')({
	first: GiantNumber,
	from: within(REACH.along),
	giants: Variants,
	land: Schema.Struct({
		first: GiantNumber,
		from: within(REACH.along),
		hasTall: Schema.Boolean,
		id: VariantId,
		up: within(REACH.up)
	})
}) {}

const Digits = Schema.String.check(Schema.isPattern(/^\d{1,20}$/u))
export const Run = Digits.pipe(Schema.brand('RideRun'))
export const Key = Digits.pipe(Schema.brand('RideKey'))
export const digits = Effect.map(Random.nextIntBetween(1, 1e15), n => `${n}`)

// Whose heart that was, and at what second of the game it broke.
export class Won extends Schema.Class<Won, {readonly brand: unique symbol}>('ride/Won')({
	at: Schema.Finite,
	// Which one it is, not its sixteen numbers.
	giant: Schema.Int.check(Schema.isBetween({maximum: 1e8 / 16, minimum: 0})),
	place: Place
}) {}
// How many of them a game remembers.
export const HEARTS = 8

// One game as any machine knows it. A phone gets it when it comes in, and brings it along: a server that began anew goes on with it.
export class GameState extends Schema.Class<GameState, {readonly brand: unique symbol}>('ride/GameState')({
	// The giants broken near its riders.
	broke: Schema.Array(GiantNumber).check(Schema.isMaxLength(64)),
	choice: Choice,
	coming: Schema.Array(News.cases.Changed).check(Schema.isMaxLength(256)),
	// How much news there was.
	heard: Schema.Int,
	run: Run,
	// How long it has run.
	seconds: Schema.Finite,
	sections: Schema.NonEmptyArray(Section).check(Schema.isMaxLength(16)),
	// The last hearts, the newest at the end.
	won: Schema.Array(Won).check(Schema.isMaxLength(HEARTS))
}) {}

// A phone comes in, for the first time or again. The page keeps this while it is away.
export class Join extends Schema.Class<Join, {readonly brand: unique symbol}>('ride/Join')({
	// How many deeds this page counted so far.
	count: Schema.Int,
	// Whether somebody rode here until now, so the rider is where its mark says.
	isLive: Schema.Boolean,
	// The seat it had is still its own for a while. Its own key comes first, then, until it has a seat, those of the pages it was opened from: a copy of a page takes the seat over once and never fights for it.
	keys: Schema.NonEmptyArray(Key).check(Schema.isMaxLength(4)),
	mark: Mark,
	place: Place,
	ride: GameState,
	// Another name whenever TODAY changes: a page from before is not understood then and is opened anew, or it would bring its old choice along for everybody.
	today: Schema.tag('minute')
}) {}

export class Welcome extends Schema.Class<Welcome, {readonly brand: unique symbol}>('ride/Welcome')({
	// One for each place.
	marks: Marks,
	// What others did to this rider since the phone last heard of this game.
	missed: Schema.Array(News.cases.Said),
	people: Schema.Array(Place),
	place: Place,
	ride: GameState
}) {}

// How many deeds a phone keeps that the server has not counted.
export const UNTOLD = 32
// Twenty times a second: where this phone's rider is at that moment of the game, and every deed the server has not counted yet.
export class Move extends Schema.Class<Move, {readonly brand: unique symbol}>('ride/Move')({
	deeds: Schema.Array(Schema.Struct({count: Schema.Int, deed: Deed})).check(Schema.isMaxLength(UNTOLD)),
	// How much news it had.
	heard: Schema.Int,
	mark: Mark,
	seconds: Schema.Finite
}) {}
// The answer: where the other three riders are, in the order of their places, who holds a place, the last deed counted, and what happened since. It waits for the third move after it, unless a friend does something nobody could foresee.
export class Moved extends Schema.Class<Moved, {readonly brand: unique symbol}>('ride/Moved')({
	count: Schema.Int,
	// How much news there was by then.
	heard: Schema.Int,
	marks: Marks,
	news: Schema.Array(News),
	people: Schema.Array(Place),
	seconds: Schema.Finite,
	// How long the answer waited.
	waited: Schema.Finite
}) {}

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
	// Its place, for as long as it stays.
	Rpc.make('room.join', {payload: Join, stream: true, success: Welcome}).middleware(RpcMember),
	Rpc.make('room.move', {error: RideError, payload: Move, success: Moved}).middleware(RpcMember),
	Rpc.make('room.feel', {payload: {feeling: Feeling}}).middleware(RpcMember)
)
