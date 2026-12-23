import type {Schema} from 'effect'
import {Effect, Option} from 'effect'

import type {SqlError} from 'effect/sql'

import type {Apns} from '@deslop/runtime/server/apns'

import {PushError} from './contract.ts'

import type {FlightsError} from '#flights/contract.ts'

export function asPushError(message: string) {
	return Effect.mapError(
		(
			cause:
				| SqlError.SqlError
				| Schema.SchemaError
				| FlightsError
				| PushError
				| Effect.Error<ReturnType<typeof Apns.Service.startActivity>>
		) => PushError.make({cause: Option.some(cause), message})
	)
}

export const asPushReadError = asPushError('The push state could not be read.')
export const asPushSaveError = asPushError('The push state could not be saved.')
