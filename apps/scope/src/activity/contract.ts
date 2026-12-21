import {Number, Schema, Struct} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'

import {RpcMember} from '@deslop/runtime/shared/auth'
import {DurationFromFiniteMillis, TimeFrame} from '@deslop/runtime/shared/time'

import {AppName, Runtime, TelemetryError} from '#telemetry/contract.ts'

// Every range is drawn in this many slots, the newest last.
export const SLOTS = 60

// How many runs settled and how many of them failed.
export type Use = {readonly failures: number; readonly runs: number}

// What happened in one slot: runs settled in it and how many of them failed.
export class Count extends Schema.Class<Count, {readonly brand: unique symbol}>('scope/Count')({
	at: Schema.Int,
	failures: Schema.Int,
	runs: Schema.Int
}) {
	// Adds up runs and failures; its initial value is a quiet slot.
	static readonly Total = Struct.makeReducer<Use>({failures: Number.ReducerSum, runs: Number.ReducerSum})

	// The count of a row that carries one among other columns.
	static readonly of = (row: Use & {readonly at: number}) =>
		Count.make({at: row.at, failures: row.failures, runs: row.runs})
}

// An operation's slot: its runs and failures, and how long the slowest twentieth of its runs took, so a picked moment says every figure the range says.
export class OperationCount extends Schema.Class<OperationCount, {readonly brand: unique symbol}>(
	'scope/OperationCount'
)({...Count.fields, p95Ms: DurationFromFiniteMillis}) {}

// The runs and failures of the range in 60 slots, slot numbers counting from the epoch, for every app and for the busiest operations.
export class ActivityOverview extends Schema.Class<ActivityOverview, {readonly brand: unique symbol}>(
	'scope/ActivityOverview'
)({
	apps: Schema.Array(Schema.Struct({name: AppName, slots: Schema.Array(Count)})),
	// The number of the slot the range starts in.
	first: Schema.Int,
	operations: Schema.Array(
		Schema.Struct({app: AppName, name: Schema.String, runtime: Runtime, slots: Schema.Array(OperationCount)})
	),
	// One slot's length in milliseconds.
	slot: Schema.Finite
}) {}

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
	// Deploy reads this one: its shape changes only together with Deploy's.
	Rpc.make('activity.watch', {error: TelemetryError, payload: TimeFrame, stream: true, success: ActivityOverview}),
	// Every app over the range as it moves on, which the Overview's heat strip draws.
	Rpc.make('activity.history', {error: TelemetryError, payload: TimeFrame, stream: true, success: History})
).middleware(RpcMember)
