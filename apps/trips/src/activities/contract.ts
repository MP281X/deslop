import {Effect, Schema, pipe} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {Tone} from '@deslop/components/tokens'
import {RpcMember} from '@deslop/runtime/shared/auth'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {PushBundle, PushError} from '#push/contract.ts'
import {absent, RideId, RidePhase} from '#rides/contract.ts'

// The symbols a leg is drawn with, on the Live Activity and in the lists.
export type Glyph = typeof Glyph.Type
export const Glyph = Schema.Literals([
	'airplane',
	'airplane.arrival',
	'bus',
	'exclamationmark.triangle.fill',
	'figure.walk',
	'tram.fill'
])

// What the day's one Live Activity shows: the leg underway or next and as many after it as fit. The phone shows the one whose moment it is on its own clock, so the countdown, its colour and the handover keep running offline; an update only changes times, platforms and what went wrong. ActivityKit allows 4 KB per update.
export class ActivityProps extends Schema.Class<ActivityProps, {readonly brand: unique symbol}>('trips/ActivityProps')({
	// Only the app installed before this one reads it, and fails without it. It can go once no phone has that app.
	delay: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
	// Once every leg passed: how the day ended.
	done: Schema.Struct({glyph: Glyph, verb: Schema.String}),
	freshUntil: Schema.OptionFromOptionalKey(DateTimeUtcFromFiniteMillis),
	// A report still has the first leg waiting after its departure, or underway after its arrival. Wait for news before moving on.
	held: absent(Schema.Int),
	legs: Schema.Array(
		Schema.Struct({
			arrives: Schema.String,
			arrivesAt: DateTimeUtcFromFiniteMillis,
			// The booked clock, struck beside a later one.
			arrivesWas: Schema.OptionFromOptionalKey(Schema.String),
			coach: Schema.OptionFromOptionalKey(Schema.String),
			departs: Schema.String,
			departsAt: DateTimeUtcFromFiniteMillis,
			departsWas: Schema.OptionFromOptionalKey(Schema.String),
			from: Schema.String,
			glyph: Glyph,
			// From when it is time to go.
			goAt: DateTimeUtcFromFiniteMillis,
			// The minutes it leaves late, which VoiceOver adds to the time left.
			late: Schema.OptionFromOptionalKey(Schema.Int),
			// The change to the next leg, in the ink of whether it still works.
			onward: Schema.OptionFromOptionalKey(
				Schema.Struct({text: Schema.String, tone: Schema.OptionFromOptionalKey(Tone)})
			),
			// The colour of the time left before it is time to go, and from then on. On board it is always green.
			paces: Schema.Struct({going: Tone, waiting: Tone}),
			// Where to stand, with no value until it is posted.
			post: Schema.OptionFromOptionalKey(
				Schema.Struct({
					label: Schema.String,
					// Only last seen there, since its report went quiet.
					last: Schema.OptionFromOptionalKey(Schema.Literal(true)),
					value: Schema.OptionFromOptionalKey(Schema.String),
					was: Schema.OptionFromOptionalKey(Schema.String)
				})
			),
			// It will not run, said in place of the time left.
			problem: Schema.OptionFromOptionalKey(Schema.String),
			seat: Schema.OptionFromOptionalKey(Schema.String),
			title: Schema.String,
			to: Schema.String
		})
	),
	// Where the day stood when the server last looked, which makes a change urgent.
	phase: RidePhase,
	// Only a broadcast carries a version. Older rows and the initial start have none.
	updatedAt: Schema.OptionFromOptionalKey(DateTimeUtcFromFiniteMillis).pipe(
		Schema.withConstructorDefault(Effect.succeedNone)
	)
}) {}

// Alternate the two storage slots at each handover, however long the journey.
export type ActivityLeg = typeof ActivityLeg.Type
export const ActivityLeg = Schema.Literals(['departure', 'arrival'])

// The content-state's props, which ActivityKit carries as a JSON string.
export const ActivityPropsJson = Schema.fromJsonString(ActivityProps)

export type ChannelId = typeof ChannelId.Type
export const ChannelId = pipe(Schema.String, Schema.brand('ChannelId'))

// One row of `activities`: a Live Activity the server started for one window of a ride on one app, updated and ended through its broadcast channel.
export class Activity extends Model.Class<Activity>('Activity')({
	abandonedUpdate: Model.FieldOption(Schema.String),
	bundle: Schema.String,
	channel: ChannelId,
	endedAt: Model.FieldOption(Schema.DateTimeUtcFromMillis),
	leg: ActivityLeg,
	// What it last showed, so only a change is pushed, and urgently only when its urgency changed.
	props: Model.JsonFromString(ActivityProps),
	rideId: RideId,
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

// The content-state's name every start, update and end carries.
export const ACTIVITY_NAME = 'JourneyActivity'

// A Live Activity the server keeps running on a phone, which the phone starts again on its channel when iOS dropped it, after a restart or an update.
export class RunningActivity extends Schema.Class<RunningActivity, {readonly brand: unique symbol}>(
	'trips/RunningActivity'
)({
	channel: ChannelId,
	name: Schema.Literal(ACTIVITY_NAME),
	// Only handed on to the phone's drawing, so an app and a server of different days still talk.
	props: Schema.String,
	startedAt: DateTimeUtcFromFiniteMillis,
	url: Schema.String
}) {}

export type RunningActivities = typeof RunningActivities.Type
export const RunningActivities = Schema.Array(RunningActivity)

export const ActivitiesRpcs = RpcGroup.make(
	Rpc.make('activities.running', {error: PushError, payload: {bundle: PushBundle}, success: RunningActivities})
).middleware(RpcMember)
