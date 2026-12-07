import {Cache, Context, Effect, Exit, Function, Layer, Option, Schema, String} from 'effect'

import {AppError, executeProcess} from '@deslop/runtime/server/process'
import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'

import {StatusJson, WhoisJson} from './contract.ts'
import type {Status, Whois} from './contract.ts'

// Only Tailscale saying it knows no such peer refuses a caller; a stopped daemon or an unreadable answer is an outage.
function unavailable(message: string) {
	return Effect.mapError(cause => {
		if (Schema.is(AppError)(cause) && String.includes(cause.message, 'peer not found')) {
			return AuthError.make({
				cause: Option.some(cause),
				message: 'Sign in first',
				reason: AuthReason.cases.SignIn.make({})
			})
		}
		return AuthError.make({cause: Option.some(cause), message, reason: AuthReason.cases.Unavailable.make({})})
	})
}

export class Tailnet extends Context.Service<
	Tailnet,
	{
		readonly status: Effect.Effect<Status, AuthError>
		readonly whois: (address: string) => Effect.Effect<Whois, AuthError>
	}
>()('@deslop/auth/tailnet/server/Tailnet') {
	static readonly layer = Layer.effect(
		Tailnet,
		Effect.gen(function* () {
			// An answer is kept a minute; a failure is asked again on the next request.
			const status = yield* Cache.makeWith(
				() =>
					executeProcess('tailscale', ['status', '--json'], {timeout: '10 seconds'}).pipe(
						Effect.flatMap(text => Effect.withSpan(Schema.decodeEffect(StatusJson)(text), 'Tailnet.decodeStatus')),
						unavailable('Cannot read the tailnet owner'),
						Effect.withSpan('Tailnet.status')
					),
				{
					capacity: 1,
					timeToLive: Exit.match({onFailure: Function.constant(0), onSuccess: Function.constant('1 minute')})
				}
			)
			const whois = yield* Cache.makeWith(
				(address: string) =>
					executeProcess('tailscale', ['whois', '--json', address], {timeout: '10 seconds'}).pipe(
						Effect.flatMap(text => Effect.withSpan(Schema.decodeEffect(WhoisJson)(text), 'Tailnet.decodeWhois')),
						unavailable('Cannot identify the tailnet caller'),
						Effect.withSpan('Tailnet.whois')
					),
				{
					capacity: 1024,
					timeToLive: Exit.match({onFailure: Function.constant(0), onSuccess: Function.constant('1 minute')})
				}
			)

			return Tailnet.of({status: Cache.get(status, 'self'), whois: address => Cache.get(whois, address)})
		})
	)
}
