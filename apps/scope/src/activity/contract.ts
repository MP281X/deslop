import {Number, Schema, Struct} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'

import {RpcMember} from '@deslop/runtime/shared/auth'
import {DateTimeUtcFromFiniteMillis, DurationFromFiniteMillis, TimeFrame} from '@deslop/runtime/shared/time'

import {AppName, AppState, OperationState, Runtime, TelemetryError, TraceId} from '#telemetry/contract.ts'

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

// One minute's length: the home's hour is 60 of them.
export const MINUTE = 60_000

// One minute's settled activity for a single operation: runs, failures and 95th percentile duration in that minute.
export class HourSlot extends Schema.Class<HourSlot, {readonly brand: unique symbol}>('scope/HourSlot')({
	...Count.fields,
	durationMs: DurationFromFiniteMillis
}) {}

// One operation's minute-by-minute history over the hour, with its reliable state and historical usual duration.
export class HourOperation extends Schema.Class<HourOperation, {readonly brand: unique symbol}>('scope/HourOperation')({
	count: Schema.Int,
	failures: Schema.Int,
	name: Schema.String,
	runtime: Runtime,
	slots: Schema.Array(HourSlot),
	state: OperationState,
	usualMs: Schema.OptionFromOptionalKey(DurationFromFiniteMillis)
}) {}

// One app in the hour: its operations' minute histories, its rolled-up minute counts and its overall state; a quiet app has neither slots nor operations.
export class HourApp extends Schema.Class<HourApp, {readonly brand: unique symbol}>('scope/HourApp')({
	name: AppName,
	operations: Schema.Array(HourOperation),
	slots: Schema.Array(Count),
	state: AppState
}) {}

// An hour of every app Scope keeps, minute by minute, the oldest minute's number counting from the epoch; an app with no runs in it has no slots.
export class Hour extends Schema.Class<Hour, {readonly brand: unique symbol}>('scope/Hour')({
	apps: Schema.Array(HourApp),
	first: Schema.Int
}) {}

// Failures of one operation no more than a quarter of an hour apart, from the first failed run's start to the last one's end; the newest failed run names the trace and the span where it broke.
export class Incident extends Schema.Class<Incident, {readonly brand: unique symbol}>('scope/Incident')({
	app: AppName,
	end: DateTimeUtcFromFiniteMillis,
	error: Schema.OptionFromOptionalKey(Schema.String),
	name: Schema.String,
	runtime: Runtime,
	span: Schema.OptionFromOptionalKey(Schema.String),
	start: DateTimeUtcFromFiniteMillis,
	trace: TraceId
}) {}

// The last ten days' incidents, the newest first.
export class Incidents extends Schema.Class<Incidents, {readonly brand: unique symbol}>('scope/Incidents')({
	incidents: Schema.Array(Incident)
}) {}

export const ActivityRpcs = RpcGroup.make(
	Rpc.make('activity.watch', {error: TelemetryError, payload: TimeFrame, stream: true, success: ActivityOverview}),
	// The hour starting at a minute, or without one the last hour as it moves on.
	Rpc.make('activity.hour', {
		error: TelemetryError,
		payload: {first: Schema.OptionFromOptionalKey(Schema.Int)},
		stream: true,
		success: Hour
	}),
	Rpc.make('activity.incidents', {error: TelemetryError, stream: true, success: Incidents})
).middleware(RpcMember)
