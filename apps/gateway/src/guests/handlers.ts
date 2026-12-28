import {Effect} from 'effect'

import {HttpServerRequest, HttpServerResponse} from 'effect/http'

import {route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {GUESTS_PATH, GuestCookie} from '@deslop/runtime/shared/auth'

import {Guests} from './server.ts'

import {authResponse} from '#identity/handlers.ts'
import {Machine} from '#machine/server.ts'

// An app asks for a cookie as it gives its page to a browser without one.
export const guestsHttp = layerHttp(
	Effect.gen(function* () {
		const guests = yield* Guests
		const machine = yield* Machine
		return [
			route.guest(
				'POST',
				GUESTS_PATH,
				authResponse(
					Effect.gen(function* () {
						yield* machine.app(
							(yield* HttpServerRequest.HttpServerRequest).headers,
							'Only this machine may make guests'
						)
						return yield* HttpServerResponse.schemaJson(GuestCookie)(yield* guests.invite)
					})
				)
			)
		]
	})
)
