import {Effect} from 'effect'

import {HttpServerRequest, HttpServerResponse} from 'effect/http'

import {route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {APPROVED_PATH, UserIds} from '@deslop/runtime/shared/auth'

import {People} from './server.ts'

import {authResponse} from '#identity/handlers.ts'
import {machineCaller} from '#tailnet/server.ts'

// An app keeps a person's copy open only while Gateway says they are approved.
export const peopleHttp = layerHttp(
	Effect.map(People, people => [
		route.guest(
			'POST',
			APPROVED_PATH,
			authResponse(
				Effect.gen(function* () {
					const request = yield* HttpServerRequest.HttpServerRequest
					yield* machineCaller(request.headers, 'Only this machine may ask who is approved')
					return yield* HttpServerResponse.schemaJson(UserIds)(
						yield* people.approved(yield* HttpServerRequest.schemaBodyJson(UserIds))
					)
				})
			)
		)
	])
)
