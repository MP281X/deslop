import {Cache, Context, Effect, Exit, Function, Layer, Option, Redacted, Schema, Stream, String, pipe} from 'effect'

import {Cookies, HttpClient, HttpClientRequest, HttpClientResponse} from 'effect/http'
import type {Headers} from 'effect/http'

import {hearing, listenToGateway, unheard} from '#server/changes.ts'
import type {HearEnded} from '#server/changes.ts'
import {machineClient, isMachine, isTailnetAddress} from '#server/machine.ts'
import {Origins} from '#server/origins.ts'
import {
	APPROVED_PATH,
	Account,
	AuthError,
	CLIENT_HEADER,
	Caller,
	DEVELOPER,
	GUESTS_PATH,
	GUEST_COOKIE,
	GuestCookie,
	IDENTIFY_PATH,
	IdentifyRequest,
	PORT_HEADER,
	PeopleAsked,
	SESSION_COOKIE,
	UserIds,
	outageUnlessRefused
} from '#shared/auth.ts'
import type {IdentifyPurpose, UserId} from '#shared/auth.ts'
import {fetchDecoded, okJson} from '#shared/fetch.ts'

// What a request carries for Gateway: the address the runtime derived, with the port when that is this machine's, and the shared browser cookies.
function carried(headers: Headers.Headers) {
	const cookies = Cookies.parseHeader(headers['cookie'] ?? '')
	return {
		address: Option.fromNullishOr(headers[CLIENT_HEADER]),
		guest: pipe(cookies[GUEST_COOKIE], Schema.decodeUnknownOption(GuestCookie), Option.map(Redacted.make<string>)),
		port: Option.filter(Option.fromUndefinedOr(headers[PORT_HEADER]), () => isMachine(headers[CLIENT_HEADER] ?? '')),
		session: pipe(
			Option.fromNullishOr(cookies[SESSION_COOKIE]),
			Option.filter(String.isNonEmpty),
			Option.map(Redacted.make<string>)
		)
	}
}

export function identifyRequestOf(app: string, headers: Headers.Headers, purpose: IdentifyPurpose) {
	return IdentifyRequest.make({...carried(headers), app, purpose})
}

export const NOBODY = Caller.make({account: Option.none(), guest: Option.none(), kind: 'guest', owner: false})

// On a local install every caller is this trusted developer, its admin.
export const LOCAL = Caller.make({
	account: Option.some(Account.make({id: DEVELOPER.id, name: DEVELOPER.name, signOut: false})),
	guest: Option.none(),
	kind: 'admin',
	owner: true
})

// Whether what a request carries may name somebody: a session, or a device or a port of this machine, which the owner may own. It may name them otherwise a moment later, without anything opened anew. Nothing a mere guest carries ever does.
function namesSomebody(request: ReturnType<typeof carried>) {
	return (
		Option.isSome(request.session) || Option.isSome(request.port) || Option.exists(request.address, isTailnetAddress)
	)
}

export function mayBeNamed(headers: Headers.Headers) {
	return namesSomebody(carried(headers))
}

// Gateway's word on who calls, the only one there is. Verification may reuse an answer; each use of a browser session is recorded.
export class Callers extends Context.Service<Callers>()('@deslop/runtime/server/callers', {
	make: Effect.fnUntraced(function* (app: string, issuer: URL) {
		const client = yield* machineClient
		const read = Effect.fnUntraced(function* (response: HttpClientResponse.HttpClientResponse) {
			if (response.status === 401 || response.status === 403) {
				const message = Option.getOrElse(yield* Effect.option(response.text), Function.constant('Sign in first'))
				return yield* AuthError.make({message, reason: response.status === 403 ? 'Refused' : 'SignIn'})
			}
			return yield* HttpClientResponse.schemaBodyJson(Caller)(yield* HttpClientResponse.filterStatusOk(response))
		})
		const ask = Effect.fnUntraced(
			function* (request: IdentifyRequest) {
				return yield* fetchDecoded(
					HttpClientRequest.bodyText(
						HttpClientRequest.post(new URL(IDENTIFY_PATH, issuer).href),
						yield* Schema.encodeEffect(Schema.fromJsonString(IdentifyRequest))(request),
						'application/json'
					),
					read,
					'10 seconds'
				)
			},
			Effect.provideService(HttpClient.HttpClient, client),
			// Only Gateway's 401 or 403 refuses a caller.
			outageUnlessRefused('The authorization service is temporarily unavailable')
		)
		const answers = yield* Cache.makeWith(ask, {
			capacity: 1024,
			timeToLive: Exit.match({onFailure: Function.constant(0), onSuccess: Function.constant('30 seconds')})
		})
		function briefly(request: IdentifyRequest) {
			return Effect.timeout(ask(request), '3 seconds')
		}
		// Kept apart, so a crowd of guests never pushes out the answer about someone signed in. Also what could not be answered is kept, or each guest would wait for a Gateway that is down at every step.
		const glimpses = yield* Cache.makeWith(briefly, {
			capacity: 4096,
			timeToLive: (exit, request) =>
				Exit.isFailure(exit) || namesSomebody(request) || Option.isNone(request.guest) ? '30 seconds' : '5 minutes'
		})
		function lookup(options: {readonly refresh: boolean}) {
			return Effect.fnUntraced(function* (headers: Headers.Headers, purpose: IdentifyPurpose) {
				const request = identifyRequestOf(app, headers, purpose)
				// A port may be somebody else's a moment later, so an answer about one is never reused.
				if (Option.isSome(request.port) || (purpose === 'use' && namesSomebody(request))) {
					return yield* ask(request)
				}
				if (options.refresh) yield* Cache.invalidate(answers, request)
				return yield* Cache.get(answers, request)
			})
		}
		return {
			// Which of these people may still use this app.
			approved: Effect.fn('Callers.approved')(
				function* (people: readonly UserId[]) {
					const request = yield* HttpClientRequest.schemaBodyJson(PeopleAsked)(
						HttpClientRequest.post(new URL(APPROVED_PATH, issuer).href),
						PeopleAsked.make({app, people})
					)
					return yield* fetchDecoded(request, okJson(UserIds), '10 seconds')
				},
				Effect.provideService(HttpClient.HttpClient, client),
				outageUnlessRefused('Gateway did not say who is approved')
			),
			// Who calls something guests may use too: in doubt, or without Gateway, a guest.
			glimpse: Effect.fnUntraced(function* (headers: Headers.Headers) {
				const request = identifyRequestOf(app, headers, 'verify')
				return Option.getOrElse(
					yield* Effect.option(Option.isSome(request.port) ? briefly(request) : Cache.get(glimpses, request)),
					Function.constant(NOBODY)
				)
			}),
			hearEnded: hearing(
				yield* listenToGateway(
					client,
					issuer,
					Effect.andThen(Cache.invalidateAll(answers), Cache.invalidateAll(glimpses))
				)
			),
			identify: lookup({refresh: false}),
			// A new guest's cookie. A page waits for it, and opens without it.
			invite: fetchDecoded(
				HttpClientRequest.post(new URL(GUESTS_PATH, issuer).href),
				okJson(GuestCookie),
				'1 second'
			).pipe(Effect.provideService(HttpClient.HttpClient, client), outageUnlessRefused('Gateway made no guest')),
			// The same as `identify` without an answer from before.
			refresh: lookup({refresh: true})
		}
	})
}) {
	static readonly layer = Layer.unwrap(
		Effect.map(Origins, origins =>
			Option.match(origins.domain, {
				onNone: () =>
					Layer.succeed(Callers, {
						approved: Effect.succeed,
						glimpse: Function.constant(Effect.succeed(LOCAL)),
						hearEnded: unheard,
						identify: Function.constant(Effect.succeed(LOCAL)),
						invite: Effect.fail(AuthError.make({message: 'A local install has no guests', reason: 'Invalid'})),
						refresh: Function.constant(Effect.succeed(LOCAL))
					}),
				onSome: named => Layer.effect(Callers, Callers.make(named.name, named.gateway))
			})
		)
	)
}

// Emits each time a session ended or someone's access changed.
export function accessChanges(hearEnded: HearEnded) {
	return Stream.unwrap(Effect.map(hearEnded, heard => Stream.fromEffectRepeat(heard)))
}
