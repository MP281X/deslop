import {Number, Schema, Struct, pipe} from 'effect'

import {Rpc} from 'effect/rpc'

import {LocalCause} from './cause.ts'
import {DurationFromFiniteMillis, TimeFrame} from './time.ts'

// What every app does, as Scope tells it: the one contract Scope serves and Deploy reads.

export class TelemetryError extends Schema.TaggedError<TelemetryError, {readonly brand: unique symbol}>()(
	'TelemetryError',
	{
		// Neither RPC nor MCP encodes the diagnostic.
		cause: LocalCause,
		message: Schema.String
	}
) {}

export type AppName = typeof AppName.Type
export const AppName = pipe(Schema.String, Schema.brand('ScopeAppName'))

export type Runtime = typeof Runtime.Type
export const Runtime = Schema.Literals(['web', 'mobile', 'server', 'unknown'])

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

export const ActivityWatch = Rpc.make('activity.watch', {
	error: TelemetryError,
	payload: TimeFrame,
	stream: true,
	success: ActivityOverview
})

export type ScopePathOptions = {
	// Only what failed.
	readonly failures?: boolean | undefined
	readonly range: string
}

// Scope's address for one app over a range, and for its logs. Every app that links to Scope builds it here, for its page through `appHref` or for its iPhone app after `scope://`.
export function scopePath(app: string, options: ScopePathOptions) {
	return `/?app=${encodeURIComponent(app)}${options.failures === true ? '&failures=1' : ''}&range=${options.range}`
}

export function scopeLogsPath(app: string) {
	return `/?source=${encodeURIComponent(app)}&view=logs`
}
