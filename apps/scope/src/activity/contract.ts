import {Schema} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'

import {ActivityWatch, AppName, Count, TelemetryError} from '@deslop/runtime/shared/activity'
import {RpcMember} from '@deslop/runtime/shared/auth'
import {DurationFromFiniteMillis, TimeFrame} from '@deslop/runtime/shared/time'

// Every range is drawn in this many slots, the newest last.
export const SLOTS = 60

// One slot of an app: its slowest operation's p95, how many runs settled in it and failed, and whether an operation ran over its usual.
export class HeatSlot extends Schema.Class<HeatSlot, {readonly brand: unique symbol}>('scope/HeatSlot')({
	...Count.fields,
	durationMs: DurationFromFiniteMillis,
	slow: Schema.Boolean
}) {}

// Every app that ran in the range in 60 slots, the first slot's number counting from the epoch.
export class History extends Schema.Class<History, {readonly brand: unique symbol}>('scope/History')({
	apps: Schema.Array(Schema.Struct({name: AppName, slots: Schema.Array(HeatSlot)})),
	first: Schema.Int,
	// One slot's length in milliseconds: a minute over the last hour, 24 minutes over a day.
	slot: Schema.Finite
}) {}

export const ActivityRpcs = RpcGroup.make(
	// Deploy reads this one too.
	ActivityWatch,
	// Every app over the range as it moves on, which the Overview's heat strip draws.
	Rpc.make('activity.history', {error: TelemetryError, payload: TimeFrame, stream: true, success: History})
).middleware(RpcMember)
