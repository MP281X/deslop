import {Effect, Schema, pipe} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {State} from '@deslop/components/tokens'
import {RpcMember} from '@deslop/runtime/shared/auth'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {absent, DurationFromMinutes, FlightId, FlightPhase} from '#flights/contract.ts'
import {Device, PhoneId, PushBundle, PushError} from '#push/contract.ts'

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

export type Note = typeof Note.Type
// One line under a leg, in the ink of the state it tells.
export const Note = Schema.OptionFromOptionalKey(
	Schema.Struct({text: Schema.String, tone: Schema.OptionFromOptionalKey(State)})
)

// What the day's one Live Activity shows: the leg underway or next and as many after it as fit, each with what it says before it leaves and on board. The phone shows the one whose moment it is on its own clock, so the countdown and the handover keep running offline; an update only changes times, platforms and what went wrong. ActivityKit allows 4 KB per update.
export class ActivityProps extends Schema.Class<ActivityProps, {readonly brand: unique symbol}>('trips/ActivityProps')({
	delay: DurationFromMinutes,
	// Once every leg passed: how the day ended.
	done: Schema.Struct({glyph: Glyph, verb: Schema.String}),
	freshUntil: Schema.OptionFromOptionalKey(DateTimeUtcFromFiniteMillis),
	// A report still has the first leg underway after its expected arrival. Wait for news before handing over.
	held: absent(Schema.Int),
	legs: Schema.Array(
		Schema.Struct({
			aboard: Note,
			ahead: Note,
			arrives: Schema.String,
			arrivesAt: DateTimeUtcFromFiniteMillis,
			// The booked time it moved from, struck beside it.
			arrivesWas: Schema.OptionFromOptionalKey(Schema.String),
			// A flight is waited for at its boarding, not its departure.
			boards: Schema.OptionFromOptionalKey(Schema.Struct({at: DateTimeUtcFromFiniteMillis, clock: Schema.String})),
			departs: Schema.String,
			departsAt: DateTimeUtcFromFiniteMillis,
			departsWas: Schema.OptionFromOptionalKey(Schema.String),
			glyph: Glyph,
			// Everyone's places: `Coach 8, 7B 7C`.
			places: Schema.OptionFromOptionalKey(Schema.String),
			// Where to stand, with no value until it is posted.
			post: Schema.OptionFromOptionalKey(
				Schema.Struct({
					label: Schema.String,
					value: Schema.OptionFromOptionalKey(Schema.String),
					was: Schema.OptionFromOptionalKey(Schema.String)
				})
			),
			// It will not run, said in place of the time left.
			problem: Schema.OptionFromOptionalKey(Schema.String),
			title: Schema.String,
			to: Schema.String
		})
	),
	// Where the day stood when the server last looked, which makes a change urgent.
	phase: FlightPhase,
	// Only a broadcast carries a version. Older rows and the initial start have none.
	updatedAt: Schema.OptionFromOptionalKey(DateTimeUtcFromFiniteMillis).pipe(
		Schema.withConstructorDefault(Effect.succeedNone)
	)
}) {}

// Alternate the two storage slots at each handover, however long the journey.
export type ActivityLeg = typeof ActivityLeg.Type
export const ActivityLeg = Schema.Literals(['departure', 'arrival'])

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
	leg: ActivityLeg,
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
