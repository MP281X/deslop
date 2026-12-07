import {Schema} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'

import {RpcMember} from '@deslop/runtime/shared/auth'
import {DateTimeUtcFromFiniteMillis, DurationFromFiniteMillis, TimeFrame} from '@deslop/runtime/shared/time'

import {AppName, Runtime, TelemetryError} from '#telemetry/contract.ts'

// Every range is drawn in this many slots, the newest last.
export const SLOTS = 60

// What happened in one slot: runs settled in it and how many of them failed.
export type Count = typeof Count.Type
export const Count = Schema.Struct({at: Schema.Int, failures: Schema.Int, runs: Schema.Int})

// The runs and failures of the range in 60 slots, slot numbers counting from the epoch, for every app and for the busiest operations.
export type Activity = typeof Activity.Type
export const Activity = Schema.Struct({
	apps: Schema.Array(Schema.Struct({name: AppName, slots: Schema.Array(Count)})),
	end: DateTimeUtcFromFiniteMillis,
	// The number of the slot the range starts in.
	first: Schema.Int,
	operations: Schema.Array(
		Schema.Struct({
			app: AppName,
			name: Schema.String,
			runtime: Runtime,
			slots: Schema.Array(Schema.Struct({...Count.fields, p50Ms: DurationFromFiniteMillis}))
		})
	),
	// One slot's length in milliseconds.
	slot: Schema.Finite
})

export const ActivityRpcs = RpcGroup.make(
	Rpc.make('activity.watch', {error: TelemetryError, payload: TimeFrame, stream: true, success: Activity})
).middleware(RpcMember)
