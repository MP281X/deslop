import {Schema, pipe} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {RpcMember} from '@deslop/runtime/shared/auth'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {DurationFromMinutes, FlightId, FlightPhase} from '#flights/contract.ts'
import {Device, PhoneId, PushBundle, PushError} from '#push/contract.ts'

// The symbols a step is drawn with, white on the Live Activity and in the day's list.
export type Glyph = typeof Glyph.Type
export const Glyph = Schema.Literals([
	'airplane',
	'airplane.arrival',
	'airplane.departure',
	'checkmark.shield.fill',
	'door.left.hand.open',
	'exclamationmark.triangle.fill',
	'figure.walk',
	'train.side.front.car'
])

// What the day's one Live Activity shows: each leg as the Dynamic Island draws it beside the camera, every step of the day with its moment, and the day as one line. The phone picks the step whose moment is next and counts down to it, so the countdown and the line keep running offline; an update only changes times, gates, platforms and problems. ActivityKit allows 4 KB per update.
export type ActivityProps = typeof ActivityProps.Type
export const ActivityProps = Schema.Struct({
	delay: DurationFromMinutes,
	// Once every step passed: how and when the day ended.
	done: Schema.Struct({at: Schema.String, glyph: Glyph, verb: Schema.String}),
	gate: Schema.OptionFromOptionalKey(Schema.String),
	// Where each leg leaves from and arrives, at what time, and its train or flight.
	legs: Schema.Array(
		Schema.Struct({
			arrives: Schema.String,
			departs: Schema.String,
			from: Schema.String,
			glyph: Glyph,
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
			// Under the train or flight: the seat, and the gate or platform once posted.
			detail: Schema.String,
			// The gate or platform moved.
			detailWarn: Schema.Boolean,
			glyph: Glyph,
			// Which of `legs` the step is on.
			leg: Schema.Int,
			// Beside the countdown: the connection after the leg, if any.
			next: Schema.String,
			problem: Schema.OptionFromOptionalKey(Schema.String),
			verb: Schema.String
		})
	)
})

// A day longer than a Live Activity may live gets one activity for its start and another for the rest.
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
export type RunningActivity = typeof RunningActivity.Type
export const RunningActivity = Schema.Struct({
	channel: ChannelId,
	name: Schema.Literal(ACTIVITY_NAME),
	props: ActivityPropsJson,
	url: Schema.String
})

export type RunningActivities = typeof RunningActivities.Type
export const RunningActivities = Schema.Array(RunningActivity)

export const ActivitiesRpcs = RpcGroup.make(
	Rpc.make('activities.running', {
		error: PushError,
		payload: Schema.Struct({bundle: PushBundle, phone: PhoneId}),
		success: RunningActivities
	})
).middleware(RpcMember)
