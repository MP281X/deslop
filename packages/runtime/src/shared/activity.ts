import {Schema, pipe} from 'effect'

import {LocalCause} from './cause.ts'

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
