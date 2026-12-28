import {Array, Context, Effect, Option, Predicate, Record, Ref, Result, Struct, pipe} from 'effect'

import {
	Cookies,
	HttpClient,
	HttpClientRequest,
	FetchHttpClient,
	HttpServerRequest,
	HttpServerResponse
} from 'effect/http'

import {Auth, refusedText, route} from '#server/auth.ts'
import {Origins, cookieDomain} from '#server/origins.ts'
import {AppRouter} from '#server/router.ts'
import {OpenTo} from '#server/strangers.ts'
import {
	Account,
	SESSION_COOKIE,
	SIGNED_IN_COOKIE,
	SIGNED_OUT_COOKIE,
	isDenied,
	isSignOutConfirmed,
	signedCookie
} from '#shared/auth.ts'
import type {AuthError} from '#shared/auth.ts'
import {fetchDecoded} from '#shared/fetch.ts'
import {ACCOUNT_PATH, SIGN_OUT_PATH} from '#shared/schema.ts'

// A sign-out from this app's page, relayed to Gateway, whose cookie every app on its domain reads.
export const signOutAtGateway = Effect.fn('Http.signOutAtGateway')(function* (gateway: string, app: string) {
	const request = yield* HttpServerRequest.HttpServerRequest
	if (request.headers['origin'] !== app) {
		return HttpServerResponse.text('Invalid sign-out origin; no changes committed', {status: 403})
	}
	// Keep app-local cookies on this host. Gateway needs only its shared session.
	const session = request.cookies[SESSION_COOKIE]
	const cookie = Predicate.isUndefined(session)
		? ''
		: Cookies.toCookieHeader(Cookies.setUnsafe(Cookies.empty, SESSION_COOKIE, session))
	const target = new URL('/sign-out', gateway)
	target.search = new URLSearchParams({next: new URL(request.url, app).searchParams.get('next') ?? app}).toString()
	const result = yield* fetchDecoded(
		HttpClientRequest.post(target.href, {headers: {cookie, origin: new URL(gateway).origin}}),
		response => Effect.succeed({confirmed: isSignOutConfirmed(response.status), cookies: response.cookies}),
		'10 seconds'
	).pipe(Effect.provideService(FetchHttpClient.RequestInit, {redirect: 'manual'}), Effect.result)
	if (Result.isFailure(result)) {
		yield* Effect.logWarning('Gateway did not confirm sign-out')
		return HttpServerResponse.text('Gateway sign-out was not confirmed; the shared session may remain', {status: 503})
	}
	if (!result.success.confirmed) return HttpServerResponse.empty({status: 503})
	// Fetch masks redirects, including their status. The proxy has seen Gateway's answer and can attest to it.
	// What the browser kept of the app, such as pictures it need not ask for again, goes with the session.
	return HttpServerResponse.mergeCookies(
		HttpServerResponse.empty({headers: {'cache-control': 'no-store', 'clear-site-data': '"cache"'}, status: 204}),
		result.success.cookies
	)
})

// The caller's account or why there is none, and with it whether the browser's pages may show offline what they saved: for as long again while its session stands, and no longer once Gateway doesn't know it. What a sign-out said is said again, as Safari forgets after a week what a page wrote, except on a device let in without a session, where nobody is signed in or out.
export const accountAnswer = Effect.fn('Http.accountAnswer')(function* (
	answer: Result.Result<Account, AuthError>,
	cookies: Record.ReadonlyRecord<string, string>,
	origins: Origins['Service']
) {
	const base = yield* Result.match(answer, {
		onFailure: error => Effect.succeed(refusedText(error)),
		onSuccess: account => HttpServerResponse.schemaJson(Account)(account, {headers: {'cache-control': 'no-store'}})
	})
	const domain = cookieDomain(origins)
	if (Option.isNone(domain) || (Result.isFailure(answer) && !isDenied(answer.failure))) return base
	const options = {...signedCookie(origins.app.origin), domain: domain.value}
	if (Result.isSuccess(answer) && answer.success.signOut) {
		const name = Record.has(cookies, SIGNED_OUT_COOKIE) ? SIGNED_OUT_COOKIE : SIGNED_IN_COOKIE
		return HttpServerResponse.setCookieUnsafe(base, name, name === SIGNED_IN_COOKIE ? answer.success.id : '1', options)
	}
	return pipe(
		Result.isSuccess(answer) ? [SIGNED_IN_COOKIE, SIGNED_OUT_COOKIE] : [SIGNED_IN_COOKIE],
		Array.filter(name => Record.has(cookies, name)),
		Array.reduce(base, (response, name) => HttpServerResponse.expireCookieUnsafe(response, name, options))
	)
})

export const accountRoutes = Effect.gen(function* () {
	const auth = yield* Auth
	// An app guests open has nothing for an account but its name, which anyone let in may ask for.
	const access = (yield* OpenTo) === 'admin' ? 'admin' : 'user'
	const opened = (yield* AppRouter).opened
	const origins = yield* Origins
	const issuer = Option.flatMap(cookieDomain(origins), () =>
		Option.map(origins.domain, domain => domain.gateway.origin)
	)
	const client = Context.get(yield* Effect.context<HttpClient.HttpClient>(), HttpClient.HttpClient)
	return [
		// Sign-in and sign-out happen at Gateway, whose cookie every app on its domain reads.
		...Array.flatMap(Option.toArray(issuer), origin => [
			route.guest(
				'GET',
				'/auth/sign-in',
				Effect.map(HttpServerRequest.HttpServerRequest, request =>
					HttpServerResponse.redirect(
						`${new URL('/sign-in', origin).href}?${new URLSearchParams({
							next: new URL(request.url, 'http://local').searchParams.get('next') ?? origins.app.origin
						})}`
					)
				)
			),
			route.guest(
				'POST',
				SIGN_OUT_PATH,
				Effect.provideService(signOutAtGateway(origin, origins.app.origin), HttpClient.HttpClient, client)
			)
		]),
		// Answers every caller with their account or why there is none.
		route.guest(
			'GET',
			ACCOUNT_PATH,
			Effect.gen(function* () {
				const request = yield* HttpServerRequest.HttpServerRequest
				const account = yield* pipe(
					auth.recheck(request.headers, access),
					Effect.map(Struct.get('account')),
					Effect.result
				)
				if (Result.isSuccess(account)) yield* opened.pipe(Ref.get, Effect.flatten, Effect.forkDetach)
				return yield* accountAnswer(account, request.cookies, origins)
			})
		)
	]
})
