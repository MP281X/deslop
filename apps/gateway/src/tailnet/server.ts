import {Cache, Context, Effect, Exit, Function, Layer, Option, Schema, String} from 'effect'

import {ChildProcessSpawner} from 'effect/process'

import {isTailnetAddress} from '@deslop/runtime/server/machine'
import {executeProcess} from '@deslop/runtime/server/process'
import {AuthError, isDenied, outageUnlessRefused} from '@deslop/runtime/shared/auth'

import {StatusJson, WhoisJson, isOwn} from './contract.ts'

// What Tailscale says of an address it does not know.
const STRANGER = 'peer not found'

export class Tailnet extends Context.Service<Tailnet>()('@deslop/gateway/tailnet/server/Tailnet', {
	make: Effect.gen(function* () {
		// An answer is kept a minute; a failure is asked again on the next request.
		const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
		const status = yield* Effect.cachedWithTTL(
			executeProcess('tailscale', ['status', '--json'], {timeout: '10 seconds'}).pipe(
				Effect.flatMap(Schema.decodeEffect(StatusJson)),
				Effect.withSpan('Tailnet.status'),
				outageUnlessRefused('Cannot read the tailnet owner'),
				Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner)
			),
			Exit.match({onFailure: Function.constant(0), onSuccess: Function.constant('1 minute')})
		)
		const whois = yield* Cache.makeWith(
			(address: string) =>
				executeProcess('tailscale', ['whois', '--json', address], {
					// Only Tailscale saying it knows no such peer refuses a caller; a stopped daemon or an unreadable answer is an outage.
					answer: ended => Option.liftPredicate(STRANGER, () => String.includes(ended.stderr, STRANGER)),
					timeout: '10 seconds'
				}).pipe(
					Effect.filterOrFail(
						answer => answer !== STRANGER,
						() => AuthError.make({message: 'Sign in first', reason: 'SignIn'})
					),
					Effect.flatMap(Schema.decodeEffect(WhoisJson)),
					Effect.withSpan('Tailnet.whois'),
					outageUnlessRefused('Cannot identify the tailnet caller')
				),
			{
				capacity: 1024,
				timeToLive: Exit.match({onFailure: Function.constant(0), onSuccess: Function.constant('1 minute')})
			}
		)

		return {
			status,
			whois(address: string) {
				return Cache.get(whois, address)
			}
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}

// The device of this machine's owner at an address; none for any other, or one Tailscale does not know.
export const ownDevice = Effect.fn('Tailnet.ownDevice')(
	function* (tailnet: Tailnet['Service'], address: string) {
		if (!isTailnetAddress(address)) return Option.none()
		const own = yield* tailnet.status
		return Option.liftPredicate(yield* tailnet.whois(address), device => isOwn(own.Self, device))
	},
	Effect.catchIf(isDenied, () => Effect.succeedNone)
)
