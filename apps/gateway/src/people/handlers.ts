import {Effect} from 'effect'

import {HttpServerRequest, HttpServerResponse} from 'effect/http'

import {route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {APPROVED_PATH, PeopleAsked, UserIds} from '@deslop/runtime/shared/auth'

import {People} from './server.ts'

import {authResponse} from '#identity/handlers.ts'
import {Machine} from '#machine/server.ts'

// An app keeps a person's copy open only while Gateway says they may use it.
export const peopleHttp = layerHttp(
	Effect.gen(function* () {
		const people = yield* People
		const machine = yield* Machine
		return [
			route.guest(
				'POST',
				APPROVED_PATH,
				authResponse(
					Effect.gen(function* () {
						const request = yield* HttpServerRequest.HttpServerRequest
						yield* machine.app(request.headers, 'Only this machine may ask who is approved')
						const asked = yield* HttpServerRequest.schemaBodyJson(PeopleAsked)
						return yield* HttpServerResponse.schemaJson(UserIds)(yield* people.allowed(asked.app, asked.people))
					})
				)
			)
		]
	})
)
