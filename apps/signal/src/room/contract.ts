import {Effect, Random, Schema, pipe} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'

import {RpcMember} from '@deslop/runtime/shared/auth'

import {WorldId} from '#places/list.ts'
import {ActKind, ActPhase, Passage} from '#rules/body.ts'
import {Deed, Foe} from '#rules/foe.ts'

// How many deeds and marks fit in one message, however long a line was held up.
const MANY = 512

const At = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])
const DIGITS = Schema.String.check(Schema.isPattern(/^\d{1,20}$/u))

// As many of us as one world holds.
export const CROWD = 8
export const UNTOLD = 64

export const SeatId = Schema.Int.check(Schema.isBetween({maximum: CROWD, minimum: 1}))

// A way of drawing a world, by the name its drawing gives it.
export const StyleId = pipe(
	Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,23}$/u)),
	Schema.brand('SignalStyle')
)

// What one of us picks for everybody. Without a style a world is drawn its first way.
export class Choice extends Schema.Class<Choice, {readonly brand: unique symbol}>('signal/Choice')({
	style: Schema.OptionFromOptionalKey(StyleId),
	world: WorldId
}) {}

// One of us at one step, as short as it can be sent.
export class Mark extends Schema.Class<Mark, {readonly brand: unique symbol}>('signal/Mark')({
	act: Schema.Struct({
		// Seconds since it began.
		age: Schema.Finite,
		isBlocked: Schema.Boolean,
		isFast: Schema.Boolean,
		isHeld: Schema.Boolean,
		isHolding: Schema.Boolean,
		kind: ActKind,
		phase: ActPhase,
		recover: Schema.Finite,
		swing: Schema.Int,
		total: Schema.Finite,
		window: Schema.Finite,
		x: Schema.Finite,
		z: Schema.Finite
	}),
	aim: Schema.Finite,
	air: Schema.Finite,
	at: At,
	beyond: Schema.Finite,
	clock: Schema.Finite,
	hp: Schema.Finite,
	isFighting: Schema.Boolean,
	isJumped: Schema.Boolean,
	pace: Schema.Finite,
	parries: Schema.Int,
	passage: Schema.OptionFromOptionalKey(Passage),
	stop: Schema.Finite,
	tick: Schema.Int,
	tilt: Schema.Finite,
	way: At,
	yaw: Schema.Finite
}) {}

export type News = typeof News.Type
export const News = Schema.TaggedUnion({
	// Filed under the step it counts at, which may be a later one than its author meant.
	Done: {deed: Deed},
	Moved: {mark: Mark, seat: SeatId}
})

export const Run = DIGITS.pipe(Schema.brand('SignalRun'))
export const Key = DIGITS.pipe(Schema.brand('SignalKey'))
export const digits = Effect.map(Random.nextIntBetween(1, 1e15), n => `${n}`)

export type Settled = typeof Settled.Type
// The enemy at the oldest step that can still change: nobody argues about anything before it.
// oxlint-disable-next-line @deslop/lint/schema-class -- The rules make and copy this plain pair on both ends.
const Settled = Schema.Struct({foe: Foe, gate: Schema.OptionFromOptionalKey(Foe), tick: Schema.Int})

// A game as every phone keeps it, so one of them can bring it back after the server started again.
export class Game extends Schema.Class<Game, {readonly brand: unique symbol}>('signal/Game')({
	choice: Choice,
	run: Run,
	seconds: Schema.Finite,
	settled: Settled
}) {}

export class Join extends Schema.Class<Join, {readonly brand: unique symbol}>('signal/Join')({
	game: Game,
	// The newest key is this page's own; the older ones are those it went on from.
	keys: Schema.NonEmptyArray(Key).check(Schema.isMaxLength(4)),
	today: Schema.tag('greatsword')
}) {}

export class Welcome extends Schema.Class<Welcome, {readonly brand: unique symbol}>('signal/Welcome')({
	// The last deed of this seat that counted.
	counted: Schema.Int,
	game: Game,
	news: Schema.Array(News).check(Schema.isMaxLength(MANY)),
	picked: Schema.Int,
	seat: SeatId
}) {}

export class Move extends Schema.Class<Move, {readonly brand: unique symbol}>('signal/Move')({
	deeds: Schema.Array(Deed).check(Schema.isMaxLength(UNTOLD)),
	mark: Mark,
	// Told again until the welcome that follows it; `n` counts the picks of this page.
	pick: Schema.OptionFromOptionalKey(Schema.Struct({choice: Choice, n: Schema.Int})),
	// Whatever was sent from another world counts for nothing in this one.
	world: WorldId
}) {}

export class Moved extends Schema.Class<Moved, {readonly brand: unique symbol}>('signal/Moved')({
	counted: Schema.Int,
	news: Schema.Array(News).check(Schema.isMaxLength(MANY)),
	seconds: Schema.Finite,
	settled: Settled,
	// Seconds the answer was held back until there was something to say.
	waited: Schema.Finite,
	world: WorldId
}) {}

export class Feeling extends Schema.Class<Feeling, {readonly brand: unique symbol}>('signal/Feeling')({
	fps: Schema.Finite,
	height: Schema.Finite,
	late: Schema.Finite,
	middle: Schema.Finite,
	opened: Schema.Finite,
	people: Schema.Finite,
	ratio: Schema.Finite,
	script: Schema.Finite,
	slowest: Schema.Finite,
	width: Schema.Finite
}) {}

export class SignalError extends Schema.TaggedError<SignalError, {readonly brand: unique symbol}>()('SignalError', {
	message: Schema.String
}) {}

export const SignalRpcs = RpcGroup.make(
	Rpc.make('room.join', {payload: Join, stream: true, success: Welcome}).middleware(RpcMember),
	Rpc.make('room.move', {error: SignalError, payload: Move, success: Moved}).middleware(RpcMember),
	Rpc.make('room.feel', {payload: {feeling: Feeling}}).middleware(RpcMember)
)
