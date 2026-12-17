import {Effect, Schema, pipe} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {RpcMember} from '@deslop/runtime/shared/auth'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {absent, DurationFromMinutes, FlightId, FlightPhase} from '#flights/contract.ts'
import {Device, PhoneId, PushBundle, PushError} from '#push/contract.ts'

// The symbols a step is drawn with, white on the Live Activity and in the day's list.
export type Glyph = typeof Glyph.Type
export const Glyph = Schema.Literals([
	'airplane',
	'airplane.arrival',
	'airplane.departure',
	'bus',
	'checkmark.shield.fill',
	'door.left.hand.open',
	'exclamationmark.triangle.fill',
	'figure.walk',
	'train.side.front.car'
])

// What the day's one Live Activity shows: the whole route and as many upcoming countdowns as fit. The phone picks the step whose moment is next and counts down to it, so the countdown and the line keep running offline; an update only changes times, gates, platforms and problems. ActivityKit allows 4 KB per update.
export class ActivityProps extends Schema.Class<ActivityProps, {readonly brand: unique symbol}>('trips/ActivityProps')({
	delay: DurationFromMinutes,
	// Once every step passed: how the day ended.
	done: Schema.Struct({glyph: Glyph, verb: Schema.String}),
	freshUntil: Schema.OptionFromOptionalKey(DateTimeUtcFromFiniteMillis),
	gate: Schema.OptionFromOptionalKey(Schema.String),
	// A report still has this leg underway after its expected arrival. Wait for news before handing over.
	held: absent(Schema.Int),
	// Where each leg leaves from and arrives, at what time, and its service.
	legs: Schema.Array(
		Schema.Struct({
			arrives: Schema.String,
			// When it arrives and leaves, so the line fills on the phone's clock. Rows saved before carry only the clocks.
			arrivesAt: Schema.OptionFromOptionalKey(DateTimeUtcFromFiniteMillis),
			arrivesChanged: Schema.OptionFromOptionalKey(Schema.Boolean),
			departs: Schema.String,
			departsAt: Schema.OptionFromOptionalKey(DateTimeUtcFromFiniteMillis),
			departsChanged: Schema.OptionFromOptionalKey(Schema.Boolean),
			from: Schema.String,
			glyph: Glyph,
			// The wait before it leaves, such as `1 h 20`, at the stop it leaves from.
			layover: Schema.OptionFromOptionalKey(Schema.String),
			position: Schema.OptionFromOptionalKey(Schema.String),
			// The booked seat, its coach first on a train: `22C`, `Coach 7 · 12C`.
			seat: Schema.OptionFromOptionalKey(Schema.String),
			status: Schema.OptionFromOptionalKey(Schema.String),
			title: Schema.String,
			to: Schema.String
		})
	),
	line: Schema.Struct({
		end: DateTimeUtcFromFiniteMillis,
		parts: Schema.Array(
			Schema.Struct({from: DateTimeUtcFromFiniteMillis, moving: Schema.Boolean, to: DateTimeUtcFromFiniteMillis})
		),
		start: DateTimeUtcFromFiniteMillis,
		ticks: Schema.Array(DateTimeUtcFromFiniteMillis)
	}),
	// Where the day stood when the server last looked, which makes a change urgent.
	phase: FlightPhase,
	steps: Schema.Array(
		Schema.Struct({
			at: DateTimeUtcFromFiniteMillis,
			compact: Schema.OptionFromOptionalKey(Schema.String),
			// The seat and boarding point, including a printed bus bay.
			detail: Schema.String,
			// The gate or platform moved.
			detailWarn: Schema.Boolean,
			glyph: Glyph,
			// Which of `legs` the step is on.
			leg: Schema.Int,
			// Beside the countdown: the connection after the leg, if any.
			next: Schema.String,
			// Separate from the seats so only the boarding point can change colour.
			post: Schema.OptionFromOptionalKey(Schema.String),
			problem: Schema.OptionFromOptionalKey(Schema.String),
			verb: Schema.String
		})
	),
	// Only a broadcast carries a version. Older rows and the initial start have none.
	updatedAt: Schema.OptionFromOptionalKey(DateTimeUtcFromFiniteMillis).pipe(
		Schema.withConstructorDefault(Effect.succeedNone)
	)
}) {}

// Alternate the two storage slots at each handover, however long the journey.
export type Leg = typeof Leg.Type
export const Leg = Schema.Literals(['departure', 'arrival'])

export type ActivityPropsJson = typeof ActivityPropsJson.Type
// The content-state's props, which ActivityKit carries as a JSON string.
export const ActivityPropsJson = Schema.fromJsonString(ActivityProps)

export type ChannelId = typeof ChannelId.Type
export const ChannelId = pipe(Schema.String, Schema.brand('ChannelId'))

// One row of `activities`: a Live Activity the server started for one window of a flight on one app, updated and ended through its broadcast channel.
export class Activity extends Model.Class<Activity>('Activity')({
	abandonedUpdate: Model.FieldOption(Schema.String),
	bundle: Schema.String,
	channel: ChannelId,
	endedAt: Model.FieldOption(Schema.DateTimeUtcFromMillis),
	flightId: FlightId,
	leg: Leg,
	// The iPhone it was started on, whose alerts it tells.
	phone: PhoneId,
	// What it last showed, so only a change is pushed, and urgently only when its urgency changed.
	props: Model.JsonFromString(ActivityProps),
	// ActivityKit's eight hours count from here.
	startedAt: Schema.DateTimeUtcFromMillis
}) {
	static readonly table = 'activities'
}

// One row of `retirements`: a channel Apple may still hold, written with the change that retired it, or before the start that will use it is sent, and forgotten only once Apple deleted it or answered that it never will, so a restart resumes it.
export class Retirement extends Model.Class<Retirement>('Retirement')({
	bundle: Schema.String,
	channel: ChannelId,
	// What the activity last showed while its end is still to be sent; none once Apple took the end, and for a channel whose start is not saved as an activity.
	props: Model.FieldOption(Model.JsonFromString(ActivityProps)),
	// The epoch for a channel written before its start is sent, which is what holds new starts until Apple deleted it.
	retiredAt: Schema.DateTimeUtcFromMillis
}) {
	static readonly table = 'retirements'
}

export type ShowAction = typeof ShowAction.Type
export const ShowAction = Schema.TaggedUnion({launch: {target: Device}, refresh: {target: Activity}})

// The content-state's name every start, update and end carries.
export const ACTIVITY_NAME = 'JourneyActivity'

// A Live Activity the server keeps running on a phone, which the phone starts again on its channel when iOS dropped it, after a restart or an update.
export class RunningActivity extends Schema.Class<RunningActivity, {readonly brand: unique symbol}>(
	'trips/RunningActivity'
)({
	channel: ChannelId,
	name: Schema.Literal(ACTIVITY_NAME),
	props: ActivityPropsJson,
	startedAt: DateTimeUtcFromFiniteMillis,
	url: Schema.String
}) {}

export type RunningActivities = typeof RunningActivities.Type
export const RunningActivities = Schema.Array(RunningActivity)

export const ActivitiesRpcs = RpcGroup.make(
	Rpc.make('activities.running', {
		error: PushError,
		payload: {bundle: PushBundle, phone: PhoneId},
		success: RunningActivities
	})
).middleware(RpcMember)
