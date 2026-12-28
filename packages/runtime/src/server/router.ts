import {Array, Context, Effect, Layer, Ref, String} from 'effect'

import {HttpRouter} from 'effect/http'
import type {HttpServerRequest} from 'effect/http'

import {MANIFEST_PATH, RPC_PATH} from '#shared/schema.ts'

export const OTLP_PATHS = ['/v1/traces', '/v1/logs']

export function pathOf(request: HttpServerRequest.HttpServerRequest) {
	return Array.headNonEmpty(String.split(request.url, '?'))
}

// Requests that say nothing of the app: its files, a socket opening, whose calls are recorded one by one, and what Scope receives, or it would record itself recording.
export function isUnrecorded(request: HttpServerRequest.HttpServerRequest) {
	const path = pathOf(request)
	return (
		(path === RPC_PATH && String.toLowerCase(request.headers['upgrade'] ?? '') === 'websocket') ||
		String.startsWith(path, '/assets/') ||
		Array.contains(['/icon', '/favicon.ico', '/apple-touch-icon.png', MANIFEST_PATH, ...OTLP_PATHS], path)
	)
}

// The router, out of an app's reach, what the app does when someone opens it, and whether guests call it, so its page gives each browser a guest's cookie.
export class AppRouter extends Context.Service<AppRouter>()('@deslop/runtime/server/router/AppRouter', {
	make: Effect.gen(function* () {
		const router = yield* HttpRouter.HttpRouter
		const guests = yield* Ref.make(false)
		const opened = yield* Ref.make(Effect.void)
		return {guests, opened, router}
	})
}) {}

export const layerAppRouter = Layer.effect(AppRouter, AppRouter.make)
