import {networkInterfaces} from 'node:os'

import {
	Array,
	Cache,
	Context,
	Effect,
	Exit,
	Function,
	Layer,
	Option,
	Predicate,
	Record,
	Result,
	Schema,
	String
} from 'effect'

import type {Headers} from 'effect/http'
import {IpNetwork, NetAddress} from 'effect/net'
import {ChildProcessSpawner} from 'effect/process'

import {AppError, executeProcess} from '@deslop/runtime/server/process'
import {AuthError, AuthReason, CLIENT_HEADER} from '@deslop/runtime/shared/auth'

import {StatusJson, WhoisJson} from './contract.ts'
import type {Status, Whois} from './contract.ts'

// Tailscale's address ranges.
const V4 = IpNetwork.fromStringUnsafe('100.64.0.0/10')
const V6 = IpNetwork.fromStringUnsafe('fd7a:115c:a1e0::/48')

export function isTailnetAddress(address: string) {
	return Option.exists(
		Result.getSuccess(NetAddress.ipFromString(address)),
		ip => IpNetwork.contains(V4, ip) || IpNetwork.contains(V6, ip)
	)
}

export function isMachine(address: string) {
	return Array.some(
		Record.values(networkInterfaces()),
		entries => Predicate.isNotUndefined(entries) && Array.some(entries, entry => entry.address === address)
	)
}

const Asked = Symbol('@deslop/gateway/tailnet/server/Machine')

// Proof that an app on this machine is asking. Only machineCaller makes one, so Gateway's machine-only answers cannot be served to anyone else.
export type Machine = {readonly [Asked]: true}

export const machineCaller = Effect.fn('Tailnet.machineCaller')(function* (headers: Headers.Headers, message: string) {
	if (isMachine(headers[CLIENT_HEADER] ?? '')) return {[Asked]: true} satisfies Machine
	return yield* AuthError.make({message, reason: AuthReason.cases.Refused.make({})})
})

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
>()('@deslop/gateway/tailnet/server/Tailnet') {
	static readonly layer = Layer.effect(
		Tailnet,
		Effect.gen(function* () {
			// An answer is kept a minute; a failure is asked again on the next request.
			const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
			const status = yield* Effect.cachedWithTTL(
				executeProcess('tailscale', ['status', '--json'], {timeout: '10 seconds'}).pipe(
					Effect.flatMap(text => Effect.withSpan(Schema.decodeEffect(StatusJson)(text), 'Tailnet.decodeStatus')),
					unavailable('Cannot read the tailnet owner'),
					Effect.withSpan('Tailnet.status'),
					Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner)
				),
				Exit.match({onFailure: Function.constant(0), onSuccess: Function.constant('1 minute')})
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

			return Tailnet.of({
				status,
				whois(address) {
					return Cache.get(whois, address)
				}
			})
		})
	)
}
